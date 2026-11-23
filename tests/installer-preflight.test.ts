import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { prepareInstallerRepo } from "./helpers/installer-fixture.ts";

test("required sources fail preflight before preview or installation changes the target", async () => {
  for (const file of ["AGENTS.md/default.md", "settings.json", "mcp.json", "mcp-adapter.json", "todo.json", "system-append-defaults.json"]) {
    for (const invalid of ["missing", "symlink"]) {
      const root = await mkdtemp(join(tmpdir(), "pi-preflight-"));
      try {
        const repo = join(root, "repo");
        const target = join(root, "agent");
        await prepareInstallerRepo(repo);
        execFileSync("git", ["init", "-q", repo]);
        await mkdir(target);
        await writeFile(join(target, "AGENTS.md"), "keep existing instructions");
        const source = join(repo, "contents", file);
        await rm(source);
        if (invalid === "symlink") {
          const outside = join(root, "outside");
          await writeFile(outside, "do not install");
          await symlink(outside, source);
        }
        for (const flags of [["--dry-run"], []]) {
          const result = spawnSync("bash", [join(repo, "scripts/install.sh"), ...flags, "--target", target], { encoding: "utf8" });
          assert.equal(result.status, 1, `${file}: ${invalid}`);
          assert.ok(result.stderr.includes(`required source must be a regular file (not a symlink): contents/${file}`), result.stderr);
          assert.deepEqual(await readdir(target), ["AGENTS.md"]);
          assert.equal(await readFile(join(target, "AGENTS.md"), "utf8"), "keep existing instructions");
          await assert.rejects(readdir(`${target}.backups`), { code: "ENOENT" });
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  }
});
