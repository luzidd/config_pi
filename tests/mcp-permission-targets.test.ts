import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";
import test from "node:test";

// Exercise the pinned package's pure parser without starting its extension.
// Node's test runner needs the package's extensionless TS alias resolved here.
function moduleUrl(source: string): string {
  return `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString("base64")}`;
}

const guards = await readFile(resolve("node_modules/@gotgenes/pi-permission-system/src/value-guards.ts"), "utf8");
const guardsUrl = JSON.stringify(moduleUrl(guards));
const pathSurfaces = await readFile(resolve("node_modules/@gotgenes/pi-permission-system/src/access-intent/path-surfaces.ts"), "utf8");
const toolKind = await readFile(resolve("node_modules/@gotgenes/pi-permission-system/src/access-intent/tool-kind.ts"), "utf8");
const toolKindUrl = JSON.stringify(moduleUrl(toolKind
  .replace('"#src/value-guards"', guardsUrl)
  .replace('"./path-surfaces"', JSON.stringify(moduleUrl(pathSurfaces)))));
const source = await readFile(resolve("node_modules/@gotgenes/pi-permission-system/src/access-intent/mcp-targets.ts"), "utf8");
assert.ok(source.includes('"#src/value-guards"') && source.includes('"./tool-kind"'));
const { createMcpPermissionTargets, createPiMcpToolTargets } = await import(moduleUrl(source
  .replace('"#src/value-guards"', guardsUrl)
  .replace('"./tool-kind"', toolKindUrl)));

test("pinned permission parser derives adapter proxy call and discovery targets", () => {
  assert.deepEqual(createMcpPermissionTargets({}), ["mcp_status"]);
  assert.deepEqual(createMcpPermissionTargets({ server: "forgejo" }), ["mcp_server_forgejo", "forgejo", "mcp_list"]);
  assert.deepEqual(createMcpPermissionTargets({ search: "issues", server: "forgejo" }), ["mcp_server_forgejo", "forgejo", "issues", "mcp_search"]);
  assert.deepEqual(createMcpPermissionTargets({ connect: "forgejo" }), ["mcp_connect_forgejo", "forgejo", "mcp_connect"]);
  assert.deepEqual(createMcpPermissionTargets({ describe: "forgejo:create_issue" }), ["forgejo_create_issue", "forgejo:create_issue", "forgejo", "create_issue", "mcp_describe"]);
  for (const args of [{ title: "example" }, '{"title":"example"}']) {
    assert.deepEqual(createMcpPermissionTargets({ tool: "forgejo_create_issue", server: "forgejo", args }), ["forgejo_create_issue", "forgejo", "mcp_call"]);
  }
  assert.deepEqual(createMcpPermissionTargets({ tool: "forgejo_team_create_issue" }, ["forgejo", "forgejo_team"]), ["forgejo_team_create_issue", "forgejo_team", "mcp_call"]);
});

test("pinned permission parser maps native MCP names to both server spellings", () => {
  assert.deepEqual(createPiMcpToolTargets("mcp__forgejo_clstb__list_issues", ["forgejo-clstb"]), [
    "forgejo-clstb_list_issues", "forgejo-clstb:list_issues", "forgejo-clstb",
    "forgejo_clstb_list_issues", "forgejo_clstb:list_issues", "forgejo_clstb",
    "list_issues", "mcp__forgejo_clstb__list_issues", "mcp_call",
  ]);
});
