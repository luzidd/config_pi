import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { prepareInstallerRepo } from "./helpers/installer-fixture.ts";

test("installer announces all tracked patch guides without applying patches", async () => {
  const workspace = join(tmpdir(), "pi-agent", "config_pi-installer-patches", "tests");
  await mkdir(workspace, { recursive: true, mode: 0o700 });
  const root = await mkdtemp(join(workspace, "session-"));
  try {
    const repo = join(root, "repo");
    const target = join(root, "agent");
    await prepareInstallerRepo(repo);
    execFileSync("git", ["init", "-q", repo]);
    const guides = ["first", "future-patch"];
    for (const name of [...guides, "untracked"]) {
      const dir = join(repo, "patches", name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "README.md"), "Review before applying");
      await writeFile(join(dir, "apply.sh"), "exit 99\n");
    }
    execFileSync("git", ["add", "--", ...guides.map((name) => `patches/${name}/README.md`)], { cwd: repo });
    for (const flags of [["--dry-run"], []]) {
      const output = execFileSync("bash", [join(repo, "scripts/install.sh"), ...flags, "--target", target], { encoding: "utf8" });
      assert.match(output, /this installer does not apply them/);
      assert.match(output, /Patch state was not checked/);
      for (const name of guides) assert.ok(output.includes(join(repo, "patches", name, "README.md")));
      assert.doesNotMatch(output, /untracked/);
      assert.equal(await readFile(join(repo, "patches/first/apply.sh"), "utf8"), "exit 99\n");
    }
    await assert.rejects(readFile(join(target, "patches/first/README.md")), { code: "ENOENT" });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
