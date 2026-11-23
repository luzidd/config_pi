import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

async function fixture(root: string) {
  const repo = join(root, "repo");
  const target = join(root, "agent");
  await mkdir(join(repo, "scripts"), { recursive: true });
  await mkdir(join(repo, "contents/AGENTS.md"), { recursive: true });
  for (const path of ["scripts/install.sh", "scripts/merge-settings.mjs", "contents/settings.json", "contents/mcp.json", "contents/mcp-adapter.json", "contents/todo.json", "contents/AGENTS.md/default.md"]) {
    await copyFile(resolve(path), join(repo, path));
  }
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["add", "--", "contents"], { cwd: repo });
  await mkdir(target);
  return { repo, target, script: join(repo, "scripts/install.sh") };
}

async function untouched(target: string) {
  for (const path of ["AGENTS.md", "settings.json", "mcp.json", "todo.json"]) {
    await assert.rejects(stat(join(target, path)), { code: "ENOENT" });
  }
  await assert.rejects(readdir(`${target}.backups`), { code: "ENOENT" });
}

test("adapter defaults preserve local overrides, servers, imports, and command references", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-adapter-merge-"));
  try {
    const { repo, target, script } = await fixture(root);
    const baseline = JSON.parse(await readFile(join(repo, "contents/mcp-adapter.json"), "utf8"));
    const added = { url: "https://example.com/added", disabled: true };
    baseline.mcpServers = { shared: { url: "https://example.com/repo" }, added };
    await writeFile(join(repo, "contents/mcp-adapter.json"), JSON.stringify(baseline));
    const marker = join(root, "command-ran");
    const local = {
      settings: { approveTools: false, allowInstall: true, localSetting: { retain: true } },
      imports: ["local-import.json"],
      localOnly: "keep",
      mcpServers: { shared: { url: "https://example.com/local", headers: { Authorization: `!touch ${marker}` }, directTools: true } },
    };
    const original = `${JSON.stringify(local)}\n`;
    await writeFile(join(target, "mcp-adapter.json"), original);
    const preview = execFileSync("bash", [script, "--dry-run", "--target", target], { encoding: "utf8" });
    assert.match(preview, /installing: mcp-adapter\.json \| would install \(merge mcpServers, settings\)/);
    assert.doesNotMatch(preview, /example\.com|Authorization|!touch|local-import/);
    assert.equal(await readFile(join(target, "mcp-adapter.json"), "utf8"), original);
    await untouched(target);
    execFileSync("bash", [script, "--target", target]);
    assert.deepEqual(JSON.parse(await readFile(join(target, "mcp-adapter.json"), "utf8")), {
      ...local, settings: { ...baseline.settings, ...local.settings }, mcpServers: { ...local.mcpServers, added },
    });
    assert.equal((await stat(join(target, "mcp-adapter.json"))).mode & 0o777, 0o600);
    const [backup] = await readdir(`${target}.backups`);
    assert.equal(await readFile(join(`${target}.backups`, backup, "mcp-adapter.json"), "utf8"), original);
    await assert.rejects(stat(marker), { code: "ENOENT" });
    const repeat = execFileSync("bash", [script, "--target", target], { encoding: "utf8" });
    assert.match(repeat, /0 file\(s\) installed, 0 backup\(s\) created/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("invalid adapter configuration aborts all installation without printing values", async () => {
  const invalid = ["{fake-test-token", "[]", '{"settings":[]}', '{"mcpServers":[]}', '{"mcpServers":{"server":"fake-test-token"}}'];
  for (const location of ["source", "destination"]) {
    for (const content of invalid) {
      const root = await mkdtemp(join(tmpdir(), "pi-adapter-invalid-"));
      try {
        const { repo, target, script } = await fixture(root);
        const path = location === "source" ? join(repo, "contents/mcp-adapter.json") : join(target, "mcp-adapter.json");
        await writeFile(path, content);
        for (const args of [["--dry-run"], []]) {
          const result = spawnSync("bash", [script, ...args, "--target", target], { encoding: "utf8" });
          assert.equal(result.status, 1);
          assert.match(result.stderr, /mcp-adapter merge failed:/);
          assert.doesNotMatch(`${result.stdout}${result.stderr}`, /fake-test-token/);
          assert.equal(await readFile(path, "utf8"), content);
          await untouched(target);
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  }
});

test("symlinked adapter configuration is rejected before installation", async () => {
  for (const location of ["source", "destination"]) {
    const root = await mkdtemp(join(tmpdir(), "pi-adapter-symlink-"));
    try {
      const { repo, target, script } = await fixture(root);
      const outside = join(root, "outside.json");
      const content = '{"settings":{},"mcpServers":{}}';
      await writeFile(outside, content);
      const path = location === "source" ? join(repo, "contents/mcp-adapter.json") : join(target, "mcp-adapter.json");
      await rm(path, { force: true });
      await symlink(outside, path);
      for (const args of [["--dry-run"], []]) {
        const result = spawnSync("bash", [script, ...args, "--target", target], { encoding: "utf8" });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /must be a regular file/);
        assert.equal((await lstat(path)).isSymbolicLink(), true);
        assert.equal(await readFile(outside, "utf8"), content);
        await untouched(target);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});

test("template pins adapter, disables native MCP, and delegates MCP approval to the bridge", async () => {
  const settings = JSON.parse(await readFile(resolve("contents/settings.json"), "utf8"));
  const adapter = JSON.parse(await readFile(resolve("contents/mcp-adapter.json"), "utf8"));
  const permissions = JSON.parse(await readFile(resolve("contents/extensions/pi-permission-system/config.json"), "utf8"));
  assert.ok(settings.packages.includes("npm:pi-mcp-adapter@7.0.1"));
  assert.ok(settings.packages.includes("npm:@gotgenes/pi-permission-system@42.2.0"));
  assert.deepEqual(settings.extensions, ["-builtin:mcp"]);
  assert.deepEqual(adapter.mcpServers, {});
  // Adapter approval is off so one call costs one dialog; permission.mcp stays
  // the enforced gate and the bridge shows server, tool, and arguments.
  assert.equal(adapter.settings.approveTools, false);
  assert.equal(adapter.settings.projectServers, "ask");
  assert.equal(adapter.settings.hostConfigDiscovery, "off");
  // Adapter 7 removed mcpScript (`scriptMode`) and replaced `jev` with
  // `semanticSearch`; both are kept off.
  for (const key of ["allowInstall", "namespaceProxyTools", "sampling", "semanticSearch"]) assert.equal(adapter.settings[key], false);
  assert.equal(adapter.settings.scriptMode, undefined);
  assert.equal(adapter.settings.jev, undefined);
  assert.equal(adapter.settings.deferWithMissingMetadata, true);
  assert.equal(permissions.permission.mcp, "ask");
});
