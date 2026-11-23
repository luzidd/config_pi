# Meaningful MCP approval details

Completed on 2026-11-22; see the [task index](../open/TODO.md) for remaining work.
Source: [developer notes](../../notes/pi-improvements.md).

## Problem

An approval showing only `Tool: mcp` and a synthetic request identifier did not
explain the pending operation. The dialog now names the server, operation/tool,
and the actual arguments.

## Acceptance criteria

## Delivered

```text
Tool call approval (Rule: *)
Tool: mcp
input: server=forgejo-clstb search=search_repos limit=3
```

- The matched rule moved into the heading; the separate `Rule:` line is gone.
- For MCP surfaces the `input:` line replaces `Request:`, which only repeated a
  policy target such as `mcp_server_forgejo-clstb`. Other tools keep `Request:`
  until their own layout tasks land.
- Proxy calls render `server`, `tool`, `search`, `describe`, `connect`,
  `action`, and `args`; direct MCP tools render their input object.
- Values are single-line, control-stripped, and capped at 500 characters, with
  a read-only **View full arguments** step when truncated.
- Authorization is unchanged: `permission.mcp` still resolves allow/ask/deny,
  and a deny blocks before any prompt.

- [x] Show the exact pending input and resolved server/tool when known, without
  implying that discovery executes a tool.
- [x] Use a clear heading with rule information, and drop the redundant request
  field rather than meaningful target scope.
- [x] Test proxy and direct shapes, long and truncated arguments, control
  characters, and narrow widths.
- [x] Keep sensitive values out of logs and never fetch credentials to enrich
  the dialog.
- [x] Record the live confirmation of the single dialog and its arguments.

## Deliberately not provided

The adapter's destructive-operation hint and its `Allow for session` /
`Allow server for this session` choices are gone. They belonged to the
adapter's own dialog, which is disabled (`approveTools: false`) so that one call
costs one decision; see the completed
[duplicate approval task](../done/approval-deduplication.md). Restoring them
would require claiming the adapter's broker event and correlating it to a Pi
tool call.

Coordinate with [permission integration research](../open/mcp-permission-integration.md).
[tool-call editing](../open/tool-call-editing.md) still owns genuine editing.
