import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import test from "node:test";
import { formatMcpRow, normalizeMcpStatus } from "../contents/extensions/status-footer.ts";

const { applyAdapterPatch } = await import(pathToFileURL(resolve("scripts/patch-mcp-adapter.mjs")).href);
const digest = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const patch = await readFile(resolve("patches/pi-mcp-adapter/7.0.1-startup-status.patch"), "utf8");
// Execute the exact added helpers, not a reimplementation. Existing cache policy
// is stubbed: these tests verify delegation, not the upstream validator itself.
const additions = patch.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1)).join("\n");
const helperSource = additions.slice(additions.indexOf("export function createDeferredMcpStatusSnapshot"));
assert.ok(helperSource.includes("export function publishDeferredMcpStatusSnapshot"));
const validated: unknown[] = [];
const helpers = runInNewContext(`${stripTypeScriptTypes(helperSource.replaceAll("export function", "function"))}\n({createDeferredMcpStatusSnapshot, publishDeferredMcpStatusSnapshot})`, {
  MCP_STATUS_EVENT: "pi-mcp-adapter/status/v1", MCP_STATUS_SNAPSHOT_VERSION: 1,
  isServerDisabled: (definition: { disabled?: boolean }) => definition.disabled === true,
  isServerCacheValid: (entry: { valid?: boolean }, definition: unknown) => { validated.push(definition); return entry.valid === true; },
  ownTools: (tools: unknown[] | undefined) => tools ?? [],
});
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const cacheEntry = (count = 2, valid = true) => ({ valid, tools: Array.from({ length: count }, () => ({ name: "tool" })), resources: [{ uri: "fixture" }] });

test("patch startup helpers publish cold/cached/disabled servers without sensitive fields or runtime access", () => {
  validated.length = 0;
  const definitions = { live: { url: "https://private.invalid", headers: { Authorization: "!never-run fixture-secret" } }, cold: {}, off: { disabled: true } };
  const cache = { servers: { live: cacheEntry(), off: cacheEntry(9) } };
  const snapshot = plain(helpers.createDeferredMcpStatusSnapshot({ mcpServers: definitions }, cache));
  assert.deepEqual(snapshot.servers.map((server: { status: string }) => server.status), ["cached", "not-connected", "disabled"]);
  assert.equal(snapshot.connectedCount, 0);
  assert.equal(snapshot.disabledCount, 1);
  assert.equal(snapshot.totalTools, 2);
  assert.equal(snapshot.totalResources, 1);
  assert.equal(snapshot.servers[2].toolCount, 0);
  assert.deepEqual(validated, [definitions.live]);
  assert.doesNotMatch(JSON.stringify(snapshot), /private|Authorization|never-run|fixture-secret|url|headers/);
  assert.equal(formatMcpRow(normalizeMcpStatus(snapshot), 100), "MCP (0/2): live · cold");
  assert.equal(formatMcpRow(normalizeMcpStatus(helpers.createDeferredMcpStatusSnapshot({ mcpServers: definitions }, null)), 100), "MCP (0/2): live · cold");
});

test("patch startup rejects invalid/malformed cache and omits stale or removed servers", () => {
  const snapshot = plain(helpers.createDeferredMcpStatusSnapshot({ mcpServers: { invalid: {}, malformed: {}, validEmpty: {} } }, {
    servers: { invalid: cacheEntry(5, false), malformed: { ...cacheEntry(), tools: "bad" }, validEmpty: cacheEntry(0), removed: cacheEntry(99) },
  }));
  assert.deepEqual(snapshot.servers.map((server: { status: string }) => server.status), ["not-connected", "not-connected", "cached"]);
  assert.equal(snapshot.totalTools, 0);
  assert.equal(snapshot.servers.length, 3);
  for (const mcpServers of [{}, { off: { disabled: true } }]) {
    assert.equal(formatMcpRow(normalizeMcpStatus(helpers.createDeferredMcpStatusSnapshot({ mcpServers }, null)), 100), undefined);
  }
});

test("patch startup follows shutdown with a populated passive footer snapshot and tolerates event consumers", () => {
  const config = { mcpServers: { forgejo: {}, radius: {} } };
  let row: string | undefined;
  const events = { emit: (name: string, snapshot: unknown) => {
    assert.equal(name, "pi-mcp-adapter/status/v1");
    row = formatMcpRow(normalizeMcpStatus(snapshot), 100);
  } };
  events.emit("pi-mcp-adapter/status/v1", { version: 1, servers: [] });
  assert.equal(row, undefined);
  helpers.publishDeferredMcpStatusSnapshot(events, config, null);
  assert.equal(row, "MCP (0/2): forgejo · radius");
  assert.doesNotThrow(() => helpers.publishDeferredMcpStatusSnapshot(undefined, config, null));
  assert.doesNotThrow(() => helpers.publishDeferredMcpStatusSnapshot({ emit: () => { throw new Error("consumer"); } }, config, null));
  assert.match(patch, /ctx\.ui\?\.setStatus\("mcp", styledStatus\);\n\+\s+publishDeferredMcpStatusSnapshot\(pi\.events, config, cache\);\n\s+return;/);
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "adapter-patch-test-"));
  const target = join(root, "package");
  const bundle = join(root, "bundle");
  await mkdir(target);
  await mkdir(bundle);
  await writeFile(join(target, "package.json"), JSON.stringify({ name: "pi-mcp-adapter", version: "5.0.0" }));
  const names = ["index.ts", "mcp-status.ts"];
  const original = "original\n";
  const patched = "patched\n";
  const diff = names.map((name) => `--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-original\n+patched\n`).join("");
  for (const name of names) await writeFile(join(target, name), original, { mode: 0o640 });
  await writeFile(join(bundle, "5.0.0-startup-status.patch"), diff);
  const manifest = { name: "pi-mcp-adapter", version: "5.0.0", patch: "5.0.0-startup-status.patch", patchSha256: digest(diff),
    files: Object.fromEntries(names.map((name) => [name, { original: digest(original), patched: digest(patched) }])) };
  await writeFile(join(bundle, "5.0.0-startup-status.json"), JSON.stringify(manifest));
  return { root, target, bundle, names, original, patched, manifest, diff };
}

test("patch application checks without mutation, applies verified bytes, preserves modes, and is idempotent", async () => {
  const f = await fixture();
  for (const name of f.names) await chmod(join(f.target, name), 0o640);
  const previousUmask = process.umask(0o077);
  try {
    assert.equal(await applyAdapterPatch(f.target, { bundle: f.bundle, check: true }), "ready to patch");
    for (const name of f.names) assert.equal(await readFile(join(f.target, name), "utf8"), f.original);
    assert.equal(await applyAdapterPatch(f.target, { bundle: f.bundle }), "patched and verified");
    for (const name of f.names) {
      assert.equal(await readFile(join(f.target, name), "utf8"), f.patched);
      assert.equal((await stat(join(f.target, name))).mode & 0o777, 0o640);
    }
    assert.equal(await applyAdapterPatch(f.target, { bundle: f.bundle }), "already patched");
    assert.equal(await applyAdapterPatch(f.target, { bundle: f.bundle, check: true }), "already patched");
    assert.deepEqual((await readdir(f.target)).sort(), [...f.names, "package.json"].sort());
  } finally {
    process.umask(previousUmask);
    await rm(f.root, { recursive: true, force: true });
  }
});

test("patch guards reject wrong version/name, modified/partial files, symlinks, and patch tampering", async () => {
  for (const scenario of ["version", "name", "modified", "partial", "symlink", "root-symlink", "tamper"]) {
    const f = await fixture();
    try {
      let target = f.target;
      if (scenario === "version" || scenario === "name") {
        await writeFile(join(f.target, "package.json"), JSON.stringify({ name: scenario === "name" ? "other" : "pi-mcp-adapter", version: scenario === "version" ? "5.0.1" : "5.0.0" }));
      } else if (scenario === "modified" || scenario === "partial") {
        await writeFile(join(f.target, "mcp-status.ts"), scenario === "partial" ? f.patched : "local modification\n");
      } else if (scenario === "symlink") {
        await rm(join(f.target, "mcp-status.ts"));
        await writeFile(join(f.root, "outside.ts"), f.original);
        await symlink(join(f.root, "outside.ts"), join(f.target, "mcp-status.ts"));
      } else if (scenario === "root-symlink") {
        target = join(f.root, "linked");
        await symlink(f.target, target);
      } else await writeFile(join(f.bundle, "5.0.0-startup-status.patch"), "tampered");
      const before = await Promise.all(f.names.map((name) => readFile(join(f.target, name), "utf8")));
      await assert.rejects(applyAdapterPatch(target, { bundle: f.bundle }));
      assert.deepEqual(await Promise.all(f.names.map((name) => readFile(join(f.target, name), "utf8"))), before);
    } finally { await rm(f.root, { recursive: true, force: true }); }
  }
});

test("patch guards validate diff paths, applicability, and output hashes before touching installed files", async () => {
  for (const scenario of ["path", "context", "output"]) {
    const f = await fixture();
    try {
      const diff = scenario === "path" ? f.diff.replaceAll("mcp-status.ts", "extra.ts") : scenario === "context" ? f.diff.replaceAll("-original", "-different") : f.diff;
      const manifest = { ...f.manifest, patchSha256: digest(diff), files: { ...f.manifest.files } };
      if (scenario === "output") manifest.files["index.ts"] = { original: digest(f.original), patched: digest("wrong output") };
      await writeFile(join(f.bundle, "5.0.0-startup-status.patch"), diff);
      await writeFile(join(f.bundle, "5.0.0-startup-status.json"), JSON.stringify(manifest));
      await assert.rejects(applyAdapterPatch(f.target, { bundle: f.bundle }));
      for (const name of f.names) assert.equal(await readFile(join(f.target, name), "utf8"), f.original);
      assert.deepEqual((await readdir(f.target)).sort(), [...f.names, "package.json"].sort());
    } finally { await rm(f.root, { recursive: true, force: true }); }
  }
});
