# One coordinated approval per tool call

Completed on 2026-11-22; see the [task index](../open/TODO.md) for remaining work. Source: [developer notes](../../notes/pi-improvements.md).

## Findings (2026-11-22)

`pi-permission-system` runs six gate producers per tool call
(`skill-read`, `path`, `external-directory`, `bash-external-directory`,
`bash-path`, `tool`) and escalates **every** gate that resolves to `ask`.
Asks are serialized by `AskDialogQueue`, so they appear one after another
rather than merging. The adapter adds a second, independent prompt through
`pi-mcp-adapter:tool-approval-request` (claim/abstain broker).

Upstream tracks this as
[pi-packages#915](https://github.com/gotgenes/pi-packages/issues/915), closed
`not_planned` on 2026-11-19 after three triage cycles without outside demand.
The maintainer's analysis rejects the obvious fix: dropping later asks is
unsafe because each surface asks a different question (for example "may this
cross the cwd boundary" versus "may this command run"), and per-surface session
grants mean the total prompt count would not fall. The recorded design is to
*coalesce*: one prompt disclosing every asking surface, whose session option
records a grant on each. That needs a multi-surface payload and session grant,
which upstream declined to build.

- [x] Trace why one call can produce several prompts (six independent gates).
- [x] Inspect the adapter's own MCP consent path (separate broker event).
- [x] Identify the upstream decision and its stated constraints.
- [x] Decide whether to keep a local workaround and how far it may go
  (delegation chosen: adapter approval off, bridge owns MCP consent).
- [x] Make the MCP dialog show the call's arguments. Confirmed live on
  2026-11-22 with `forgejo-clstb_search_repos`: the dialog rendered
  `input: {"q":"pi","limit":3}` and the call ran.
- [x] Confirm a single decision per MCP call. Confirmed live on 2026-11-22:
  one dialog appeared and the call ran.
- [x] Exercise the **View full arguments** path with arguments over 500
  characters. Confirmed live on 2026-11-22 with a truncated query.

## Current policy already avoids most duplication

`skill`, `path`, and `external_directory` are `allow`, so reads typically hit
one `ask` (the `tool` gate); `bash` is a single `ask` for the same reason. The
October screenshots predate `skill: "allow"`.

Remaining duplication is therefore mostly:

1. **MCP calls** — the permission bridge asks for the proxy `mcp` call, then the
   adapter asks again in its own dialog with server, tool, arguments, and
   destructive hints.
2. **Re-raised asks** if a user later sets `path`/`external_directory` to `ask`,
   or when two `ask` surfaces legitimately apply.

## Local workaround implemented (uncommitted)

Two changes, both uncommitted:

1. `contents/extensions/permission-bridge.ts` reuses one approval for the same
   `toolCallId` and identical classified targets, covering `Allow once` and
   `Approve without result review`. A `deny` still blocks first, a different
   call or target still asks, and records expire with the call's result.
2. `contents/mcp-adapter.json` sets `approveTools: false`, so the adapter no
   longer raises its own second dialog. The bridge prompt now renders the
   proxy call's `server`, `tool`, and `args` as a single-line preview capped at
   500 characters and stripped of control characters. When the preview is
   truncated the dialog adds a **View full arguments** action that opens the
   complete text in the editor before returning to the same decision; hidden
   arguments are never the only option. That view is read only: a modified
   buffer is ignored and reports that the call is unchanged. Editing a pending
   call is a separate design in
   [tool-call editing](../open/tool-call-editing.md), because it must reclassify targets
   and re-authorize before execution.

The upstream MCP preview never fired for proxy calls: its formatter reads
`input.arguments`, while the proxy tool passes `args`.

This is deliberately narrower than coalescing and diverges from upstream's
stated preference: the later gate's question is answered by the earlier
approval instead of being disclosed. It is safe only because the same call and
at most the same targets were just approved, and because session grants in this
bridge are keyed by tool and target rather than by surface.

Trade-off accepted: the adapter's destructive-hint dialog and its
`Allow for session` / `Allow server for this session` choices are gone. Internal
adapter calls that never reach the `tool_call` boundary are now unapproved by
that dialog, so `permission.mcp` and host trust carry the weight.

## Not attempted

- **MCP broker coordination.** Claiming
  `pi-mcp-adapter:tool-approval-request` would keep the adapter's destructive
  hint and its per-tool/server session grants in a single dialog. The request
  carries no Pi `toolCallId`, so correlation is indirect. Kept as the option if
  the destructive hint turns out to be worth the complexity.
- **True coalescing.** Requires an upstream payload/session-grant change.
- **Subagent forwarding duplication.** Not investigated.

## Acceptance criteria

A call needing consent gets one decision without losing an enforced
restriction, and any dropped or merged question is explicit rather than
implicit. Result review remains a separate post-execution step.
