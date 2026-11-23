# MCP integration

Selected: **[`pi-mcp-adapter@7.0.1`](https://pi.dev/packages/pi-mcp-adapter)**,
with native MCP explicitly disabled in the setup template. This supersedes the
native-first decision. Public status snapshots and lifecycle controls supply
capabilities needed by the planned footer; see
[MCP configuration ownership](../../README.md#mcp-servers).

Reviewed the exact published tarball (integrity verified), configuration,
proxy/direct approval paths, native-file translation, startup controls, and
status API. This is a focused integration review, not a complete security audit.
Adapter 7.0.1 reads Pi's `mcp.json` files on Pi ≥0.99 and does not rewrite them.
The separate `mcp-adapter.json` baseline seeds conservative defaults; live
credentials and servers are not automatically migrated. Cold-cache discovery
can start servers unless deferred; credential/server commands remain outside
tool-call approval.

- [ ] List the MCP servers actually needed.
- [ ] Verify deployed proxy/direct approval, denial, and result review, including
  internal/UI boundaries and possible duplicate approval prompts. The pinned
  permission-system 42.2.0 parses proxy targets and native `mcp__` tool names.
  Earlier Forgejo proxy-version and direct repository/issue-list smoke tests
  passed with 36.2.0; recheck after the permission-system upgrade.
- [ ] Review which existing OMP MCP definitions are worth carrying over; do not
  copy the configuration wholesale.

The detailed follow-up is in [MCP permission integration](mcp-permission-integration.md),
with separate tasks for [approval details](../done/mcp-approval-details.md) and
[duplicate approval coordination](../done/approval-deduplication.md).

The broader tool-replacement question is in [MCP tool IO](mcp-tool-io.md).
Remaining integration planning; see the [task index](TODO.md) for approval constraints.
