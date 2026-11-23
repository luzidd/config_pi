import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const installer = resolve("scripts/install.sh");

test("installer copies only tracked files and leaves local credentials untouched", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-install-test-"));
  const repo = join(root, "repo");
  const target = join(root, "agent");
  try {
    for (const dir of ["scripts", "contents/AGENTS.md", "contents/SYSTEM", "contents/extensions", "contents/prompts", "contents/skills"]) {
      await mkdir(join(repo, dir), { recursive: true });
    }
    await copyFile(installer, join(repo, "scripts/install.sh"));
    await copyFile(resolve("scripts/merge-settings.mjs"), join(repo, "scripts/merge-settings.mjs"));
    await copyFile(resolve("contents/mcp.json"), join(repo, "contents/mcp.json"));
    await copyFile(resolve("contents/mcp-adapter.json"), join(repo, "contents/mcp-adapter.json"));
    await writeFile(join(repo, ".gitignore"), "contents/auth.json\ncontents/.env\n");
    await writeFile(join(repo, "contents/settings.json"), JSON.stringify({ theme: "dark", enabledModels: ["zai/glm-5.3"], modelThinkingLevels: { "zai/glm-5.3": "high" }, lastChangelogVersion: "ignored" }));
    await writeFile(join(repo, "contents/AGENTS.md/default.md"), "default global instructions");
    await writeFile(join(repo, "contents/AGENTS.md/special.md"), "candidate global instructions");
    await writeFile(join(repo, "contents/SYSTEM/special.md"), "candidate system prompt");
    await writeFile(join(repo, "contents/todo.json"), "{}");
    await writeFile(join(repo, "contents/extensions/status.ts"), "tracked extension");
    await writeFile(join(repo, "contents/prompts/review.md"), "tracked prompt");
    await mkdir(join(repo, "contents/skills/review"));
    await writeFile(join(repo, "contents/skills/review/SKILL.md"), "tracked skill");
    await writeFile(join(repo, "contents/extensions/.gitkeep"), "");
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["add", "--", "contents/settings.json", "contents/mcp.json", "contents/mcp-adapter.json", "contents/AGENTS.md", "contents/SYSTEM", "contents/todo.json", "contents/extensions/status.ts", "contents/prompts/review.md", "contents/skills/review/SKILL.md", "contents/extensions/.gitkeep"], { cwd: repo });

    await writeFile(join(repo, "contents/auth.json"), "ignored local credentials");
    await writeFile(join(repo, "contents/.env"), "ignored environment");
    await writeFile(join(repo, "contents/extensions/untracked.ts"), "untracked extension");
    await writeFile(join(repo, "contents/prompts/untracked.md"), "untracked prompt");
    await mkdir(target);
    await writeFile(join(target, "auth.json"), "existing credentials");

    const script = join(repo, "scripts/install.sh");
    const preview = execFileSync("bash", [script, "--dry-run", "--target", target], { encoding: "utf8" });
    assert.match(preview, /preview: 8 file\(s\) installed, 0 backup\(s\) created/);
    assert.doesNotMatch(preview, /auth\.json|\.env|untracked|\.gitkeep|special\.md/);

    const output = execFileSync("bash", [script, "--target", target], { encoding: "utf8" });
    assert.match(output, /done: 8 file\(s\) installed, 0 backup\(s\) created/);
    // Every file line names its state, and the run closes with the installed list.
    assert.match(output, /installing: AGENTS\.md \| installed/);
    assert.match(output, /installing: settings\.json \| installed \(merge /);
    assert.match(output, /installed files:\n  - AGENTS\.md\n/);
    assert.doesNotMatch(output, /^unchanged /m);
    assert.equal(await readFile(join(target, "auth.json"), "utf8"), "existing credentials");
    assert.equal(await readFile(join(target, "AGENTS.md"), "utf8"), "default global instructions");
    assert.equal(await readFile(join(target, "todo.json"), "utf8"), "{}");
    assert.deepEqual(JSON.parse(await readFile(join(target, "mcp.json"), "utf8")), { autoEnableCodemode: false, mcpServers: {} });
    assert.equal((await stat(join(target, "mcp.json"))).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(await readFile(join(target, "mcp-adapter.json"), "utf8")), JSON.parse(await readFile(resolve("contents/mcp-adapter.json"), "utf8")));
    assert.equal((await stat(join(target, "mcp-adapter.json"))).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(await readFile(join(target, "settings.json"), "utf8")), { theme: "dark", enabledModels: ["zai/glm-5.3"], modelThinkingLevels: { "zai/glm-5.3": "high" } });
    assert.equal(await readFile(join(target, "extensions/status.ts"), "utf8"), "tracked extension");
    assert.equal(await readFile(join(target, "prompts/review.md"), "utf8"), "tracked prompt");
    assert.equal(await readFile(join(target, "skills/review/SKILL.md"), "utf8"), "tracked skill");
    await assert.rejects(readFile(join(target, "SYSTEM.md")), { code: "ENOENT" });
    await assert.rejects(readFile(join(target, "AGENTS.md/special.md")), { code: "ENOTDIR" });
    await assert.rejects(readFile(join(target, "extensions/untracked.ts")), { code: "ENOENT" });
    await assert.rejects(readFile(join(target, "prompts/untracked.md")), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("settings merge preserves local model choices and unrelated packages", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-settings-merge-"));
  const repo = join(root, "repo");
  const target = join(root, "agent");
  const source = {
    theme: "dark", steeringMode: "all", terminal: { showTerminalProgress: true },
    extensions: ["-builtin:mcp"],
    packages: ["npm:@gotgenes/pi-permission-system@39.0.2", "npm:@gamaraan/todos-tool@0.3.0"],
    enabledModels: ["source/model"], modelThinkingLevels: { "source/model": "high" },
    lastChangelogVersion: "source-version", ignoredExtra: "not deployed",
  };
  const local = {
    theme: "light", quietStartup: true, terminal: { showImages: false, showTerminalProgress: false },
    extensions: ["./local.ts", "+builtin:mcp", "builtin:mcp", "-builtin:mcp", "-builtin:browser"],
    packages: ["npm:local-only@4.0.0", { source: "npm:@gotgenes/pi-permission-system@32.0.0", extensions: [] }],
    enabledModels: [], modelThinkingLevels: { "local/model": "low" },
    lastChangelogVersion: "local-version",
  };
  try {
    for (const dir of ["scripts", "contents/AGENTS.md", "contents/extensions", "contents/prompts", "contents/skills"]) await mkdir(join(repo, dir), { recursive: true });
    await copyFile(installer, join(repo, "scripts/install.sh"));
    await copyFile(resolve("scripts/merge-settings.mjs"), join(repo, "scripts/merge-settings.mjs"));
    await copyFile(resolve("contents/mcp.json"), join(repo, "contents/mcp.json"));
    await copyFile(resolve("contents/mcp-adapter.json"), join(repo, "contents/mcp-adapter.json"));
    await writeFile(join(repo, "contents/settings.json"), JSON.stringify(source));
    await writeFile(join(repo, "contents/AGENTS.md/default.md"), "default global instructions");
    await writeFile(join(repo, "contents/todo.json"), "{}");
    await writeFile(join(repo, "contents/extensions/status.ts"), "tracked extension");
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["add", "--", "contents/settings.json", "contents/mcp.json", "contents/mcp-adapter.json", "contents/AGENTS.md/default.md", "contents/todo.json", "contents/extensions/status.ts"], { cwd: repo });
    await mkdir(target);
    await writeFile(join(target, "settings.json"), JSON.stringify(local));

    const script = join(repo, "scripts/install.sh");
    const preview = execFileSync("bash", [script, "--dry-run", "--target", target], { encoding: "utf8" });
    assert.match(preview, /installing: settings\.json \| would install \(merge theme, steeringMode, extensions, packages, terminal\.showTerminalProgress\)/);
    assert.doesNotMatch(preview, /source\/model|local\/model|source-version/);
    assert.deepEqual(JSON.parse(await readFile(join(target, "settings.json"), "utf8")), local);
    await assert.rejects(readdir(`${target}.backups`), { code: "ENOENT" });

    const output = execFileSync("bash", [script, "--target", target], { encoding: "utf8" });
    assert.match(output, /6 file\(s\) installed, 1 backup\(s\) created/);
    const settings = JSON.parse(await readFile(join(target, "settings.json"), "utf8"));
    assert.equal(settings.theme, "dark");
    assert.equal(settings.steeringMode, "all");
    assert.deepEqual(settings.extensions, ["./local.ts", "-builtin:browser", "-builtin:mcp"]);
    assert.deepEqual(settings.terminal, { showImages: false, showTerminalProgress: true });
    assert.deepEqual(settings.packages, ["npm:local-only@4.0.0", { source: "npm:@gotgenes/pi-permission-system@39.0.2", extensions: [] }, "npm:@gamaraan/todos-tool@0.3.0"]);
    assert.deepEqual(settings.enabledModels, []);
    assert.deepEqual(settings.modelThinkingLevels, { "local/model": "low" });
    assert.equal(settings.lastChangelogVersion, "local-version");
    assert.equal(settings.quietStartup, true);
    assert.equal(settings.ignoredExtra, undefined);
    assert.equal((await stat(join(target, "settings.json"))).mode & 0o777, 0o600);
    const [backup] = await readdir(`${target}.backups`);
    assert.ok(backup);
    assert.equal((await stat(join(`${target}.backups`, backup))).mode & 0o777, 0o700);
    assert.deepEqual(JSON.parse(await readFile(join(`${target}.backups`, backup, "settings.json"), "utf8")), local);

    const repeat = execFileSync("bash", [script, "--target", target], { encoding: "utf8" });
    assert.match(repeat, /installing: settings\.json \| unchanged/);
    assert.match(repeat, /0 file\(s\) installed, 0 backup\(s\) created/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("invalid destination settings abort before any managed file changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-settings-invalid-"));
  const repo = join(root, "repo");
  const target = join(root, "agent");
  try {
    for (const dir of ["scripts", "contents/AGENTS.md", "contents/extensions", "contents/prompts", "contents/skills"]) await mkdir(join(repo, dir), { recursive: true });
    await copyFile(installer, join(repo, "scripts/install.sh"));
    await copyFile(resolve("scripts/merge-settings.mjs"), join(repo, "scripts/merge-settings.mjs"));
    await copyFile(resolve("contents/mcp.json"), join(repo, "contents/mcp.json"));
    await copyFile(resolve("contents/mcp-adapter.json"), join(repo, "contents/mcp-adapter.json"));
    await writeFile(join(repo, "contents/settings.json"), JSON.stringify({ theme: "dark" }));
    await writeFile(join(repo, "contents/AGENTS.md/default.md"), "managed rules");
    await writeFile(join(repo, "contents/todo.json"), "{}");
    execFileSync("git", ["init", "-q", repo]);
    execFileSync("git", ["add", "--", "contents/settings.json", "contents/mcp.json", "contents/mcp-adapter.json", "contents/AGENTS.md/default.md", "contents/todo.json"], { cwd: repo });
    await mkdir(target);
    await writeFile(join(target, "settings.json"), "{broken JSON");
    const result = spawnSync("bash", [join(repo, "scripts/install.sh"), "--target", target], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /settings merge failed: .* contains invalid JSON/);
    assert.equal(await readFile(join(target, "settings.json"), "utf8"), "{broken JSON");
    await assert.rejects(readFile(join(target, "AGENTS.md")), { code: "ENOENT" });

    await writeFile(join(target, "settings.json"), "{}");
    await writeFile(join(repo, "contents/settings.json"), "{broken source");
    const invalidSource = spawnSync("bash", [join(repo, "scripts/install.sh"), "--target", target], { encoding: "utf8" });
    assert.equal(invalidSource.status, 1);
    assert.match(invalidSource.stderr, /settings merge failed: .* contains invalid JSON/);
    assert.equal(await readFile(join(target, "settings.json"), "utf8"), "{}");
    await assert.rejects(readFile(join(target, "AGENTS.md")), { code: "ENOENT" });
    await assert.rejects(readdir(`${target}.backups`), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
