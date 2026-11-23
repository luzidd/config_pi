import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

// Every installer test starts with the same complete baseline, then overrides
// only the inputs relevant to its scenario. Resource directories stay empty.
export async function prepareInstallerRepo(repo: string): Promise<void> {
  const files = [
    "scripts/install.sh", "scripts/merge-settings.mjs",
    "contents/settings.json", "contents/mcp.json", "contents/mcp-adapter.json",
    "contents/AGENTS.md/default.md", "contents/todo.json", "contents/system-append-defaults.json",
  ];
  for (const file of files) {
    await mkdir(dirname(join(repo, file)), { recursive: true });
    await copyFile(resolve(file), join(repo, file));
  }
}
