import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

async function createFixture(root: string, source?: Record<string, unknown>) {
  const repo = join(root, "repo");
  const target = join(root, "agent");
  for (const dir of ["scripts", "contents/AGENTS.md", "contents/extensions", "contents/prompts", "contents/skills"]) {
    await mkdir(join(repo, dir), { recursive: true });
  }
  await copyFile(resolve("scripts/install.sh"), join(repo, "scripts/install.sh"));
  await copyFile(resolve("scripts/merge-settings.mjs"), join(repo, "scripts/merge-settings.mjs"));
  await copyFile(resolve("contents/mcp.json"), join(repo, "contents/mcp.json"));
  await copyFile(resolve("contents/mcp-adapter.json"), join(repo, "contents/mcp-adapter.json"));
  if (source) await writeFile(join(repo, "contents/mcp.json"), JSON.stringify(source));
  await writeFile(join(repo, "contents/settings.json"), JSON.stringify({ theme: "dark" }));
  await writeFile(join(repo, "contents/AGENTS.md/default.md"), "managed instructions");
  await writeFile(join(repo, "contents/todo.json"), "{}");
  execFileSync("git", ["init", "-q", repo]);
  execFileSync("git", ["add", "--", "contents/settings.json", "contents/mcp.json", "contents/mcp-adapter.json", "contents/AGENTS.md/default.md", "contents/todo.json"], { cwd: repo });
  await mkdir(target);
  return { repo, target, script: join(repo, "scripts/install.sh") };
}

async function assertNoInstallation(target: string) {
  await assert.rejects(stat(join(target, "AGENTS.md")), { code: "ENOENT" });
  await assert.rejects(stat(join(target, "settings.json")), { code: "ENOENT" });
  await assert.rejects(readdir(`${target}.backups`), { code: "ENOENT" });
}

test("MCP merge adds missing servers without changing local definitions or executing headers", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-mcp-merge-"));
  const added = { url: "https://example.com/new/mcp", enabled: false, exposure: "deferred" };
  try {
    const { target, script } = await createFixture(root, {
      autoEnableCodemode: false,
      mcpServers: { shared: { url: "https://example.com/repo/mcp" }, added },
    });
    const marker = join(root, "header-command-ran");
    const local = {
      autoEnableCodemode: true,
      customLocalSetting: "keep",
      mcpServers: {
        shared: {
          url: "https://example.com/local/mcp", enabled: false, exposure: "hidden",
          toolExposure: { "delete_*": "hidden" }, headers: { Authorization: `!touch ${marker}` },
        },
        personal: { command: "not-an-executable", args: ["do-not-run"], env: { TOKEN: "${LOCAL_TOKEN}" } },
      },
    };
    const original = `${JSON.stringify(local)}\n`;
    await writeFile(join(target, "mcp.json"), original);

    const preview = execFileSync("bash", [script, "--dry-run", "--target", target], { encoding: "utf8" });
    assert.match(preview, /installing: mcp\.json \| would install \(merge mcpServers\)/);
    assert.doesNotMatch(preview, /example\.com|Authorization|LOCAL_TOKEN|!touch/);
    assert.equal(await readFile(join(target, "mcp.json"), "utf8"), original);
    await assertNoInstallation(target);

    const output = execFileSync("bash", [script, "--target", target], { encoding: "utf8" });
    assert.match(output, /5 file\(s\) installed, 1 backup\(s\) created/);
    assert.doesNotMatch(output, /example\.com|Authorization|LOCAL_TOKEN|!touch/);
    assert.deepEqual(JSON.parse(await readFile(join(target, "mcp.json"), "utf8")), {
      ...local, mcpServers: { ...local.mcpServers, added },
    });
    assert.equal((await stat(join(target, "mcp.json"))).mode & 0o777, 0o600);
    const [backup] = await readdir(`${target}.backups`);
    assert.ok(backup);
    assert.equal((await stat(join(`${target}.backups`, backup))).mode & 0o777, 0o700);
    assert.equal(await readFile(join(`${target}.backups`, backup, "mcp.json"), "utf8"), original);
    await assert.rejects(stat(marker), { code: "ENOENT" });

    const repeat = execFileSync("bash", [script, "--target", target], { encoding: "utf8" });
    assert.match(repeat, /installing: mcp\.json \| unchanged/);
    assert.match(repeat, /0 file\(s\) installed, 0 backup\(s\) created/);
    assert.equal((await readdir(`${target}.backups`)).length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("empty MCP baseline preserves existing configuration byte for byte", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-mcp-unchanged-"));
  try {
    const { target, script } = await createFixture(root);
    const original = '{ "autoEnableCodemode": true, "mcpServers": {}, "localOnly": 42 }\n\n';
    await writeFile(join(target, "mcp.json"), original);
    const output = execFileSync("bash", [script, "--target", target], { encoding: "utf8" });
    assert.match(output, /installing: mcp\.json \| unchanged/);
    assert.equal(await readFile(join(target, "mcp.json"), "utf8"), original);
    await assert.rejects(readdir(`${target}.backups`), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("MCP baseline seeds only absent keys and keeps existing server configuration", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-mcp-seed-"));
  try {
    const { target, script } = await createFixture(root);
    const servers = { personal: { url: "https://example.com/mcp", enabled: false, exposure: "direct" } };
    await writeFile(join(target, "mcp.json"), JSON.stringify({ mcpServers: servers }));
    const output = execFileSync("bash", [script, "--target", target], { encoding: "utf8" });
    assert.match(output, /installing: mcp\.json \| installed \(merge autoEnableCodemode\)/);
    assert.deepEqual(JSON.parse(await readFile(join(target, "mcp.json"), "utf8")), {
      autoEnableCodemode: false, mcpServers: servers,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("invalid MCP configuration aborts before any installation and never prints values", async () => {
  const invalid = [
    "{broken JSON with fake-test-token",
    "[]",
    JSON.stringify({ autoEnableCodemode: "fake-test-token" }),
    JSON.stringify({ mcpServers: [] }),
    JSON.stringify({ mcpServers: { server: "fake-test-token" } }),
  ];
  for (const location of ["source", "destination"]) {
    for (const content of invalid) {
      const root = await mkdtemp(join(tmpdir(), "pi-mcp-invalid-"));
      try {
        const { repo, target, script } = await createFixture(root);
        const path = location === "source" ? join(repo, "contents/mcp.json") : join(target, "mcp.json");
        await writeFile(path, content);
        for (const args of [["--dry-run"], []]) {
          const result = spawnSync("bash", [script, ...args, "--target", target], { encoding: "utf8" });
          assert.equal(result.status, 1);
          assert.match(result.stderr, /mcp merge failed:/);
          assert.doesNotMatch(`${result.stdout}${result.stderr}`, /fake-test-token/);
          assert.equal(await readFile(path, "utf8"), content);
          await assertNoInstallation(target);
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  }
});

test("symlinked MCP configuration is rejected without following or replacing it", async () => {
  for (const location of ["source", "destination"]) {
    const root = await mkdtemp(join(tmpdir(), "pi-mcp-symlink-"));
    try {
      const { repo, target, script } = await createFixture(root);
      const outside = join(root, "outside.json");
      const content = '{"autoEnableCodemode":true,"mcpServers":{}}';
      await writeFile(outside, content);
      const path = location === "source" ? join(repo, "contents/mcp.json") : join(target, "mcp.json");
      await rm(path, { force: true });
      await symlink(outside, path);
      for (const args of [["--dry-run"], []]) {
        const result = spawnSync("bash", [script, ...args, "--target", target], { encoding: "utf8" });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /mcp merge failed: .* must be a regular file/);
        assert.equal((await lstat(path)).isSymbolicLink(), true);
        assert.equal(await readFile(outside, "utf8"), content);
        await assertNoInstallation(target);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});
