# MCP server status in the footer

Show active MCP servers in the existing status footer, with basic connection
state and discovered tool counts.

Use the selected [pi-mcp-adapter backend](../../README.md#mcp-servers) and its
public `pi-mcp-adapter/status/v1` feed; do not create another MCP client just to
collect status. The passive third row is now implemented in
`contents/extensions/status-footer.ts` with renderer/lifecycle tests. Scope
prefixes and extended live state-transition checks remain outstanding.

## Selected layout

The following records the earlier layout. The
[presentation task](../done/mcp-footer-presentation.md) proposed configurable state
colors, a colon after the aggregate, and middle dots between all servers;
those are implemented there. Scope prefixes remain the open part of this task.

Preserve the existing two rows, including their left- and right-edge alignment.
Add a left-aligned third row for MCP:

```text
gpt-6.1-sol • medium   │ 33.2% / 272K                                                                                pi-customization
OpenAI Codex • $22.139 │ 5h 46% (2h) · 7d 54% (2d 11h)                                               ~/Projects/pi-agent-setup (main)
MCP (3/5) • u:forgejo-abc(151) · p:psql(20) · u:jira-company1(30) • u:forgejo-def · u:obsidian
```

- `MCP (3/5)` means connected / enabled servers, after project overrides.
  Exclude disabled servers; hide the third row when none are enabled.
- `u:` identifies a user-level server; `p:` identifies a project-level server.
  Use the effective definition's scope when a project overrides a user entry.
- List connected servers first, with discovered tool counts in parentheses.
  Separate entries with ` · ` and the connected/unavailable groups with ` • `.
  Use `(?)` for a connected server whose tool count is unknown, not `(0)` or a
  missing count. Unavailable entries have no count, as in the selected example.
- Keep unavailable entries subdued. Missing servers are common and not
  inherently catastrophic; prioritize knowing which servers are available.
- When width is limited, drop unavailable names first, retaining the aggregate
  ratio. Preserve connected names, scope prefixes, and counts as long as they
  fit; then show complete connected entries plus `… +N` for those omitted.
  At extremely narrow widths, fall back to the aggregate and truncate safely.
- Do not add a `disconnected:` label, a separate scope row, or rotating content.

## Implemented behavior and remaining scope

The implementation preserves both existing rows and adds an all-dim third row.
It uses names without `u:`/`p:` because adapter 7.0.1 does not publish effective
scope; do not guess by reading configuration or authentication files. This is
an intentional limitation relative to the selected layout above.

Disabled entries are excluded. Connected entries carry counts; cached,
not-connected, failed, needs-auth, and trust-blocked entries are displayed as
unavailable names (blocked definitions remain in the configured-enabled total).
Unknown/invalid status data shows `MCP (?)`, not an invented total. Deferred
cached startup may not emit the public snapshot until normal MCP use initializes
the adapter. The footer does not force that initialization or parse status text.
The reviewed [7.0.1 startup patch](../../patches/pi-mcp-adapter/README.md)
publishes the configured/cached server snapshot on the existing deferred path,
without initializing connections. Apply and verify it explicitly after package
reinstallation. On 2026-10-03, the user confirmed
`MCP (0/2) • forgejo-clstb · radius` immediately after `/reload`, before MCP use.
Both configured servers were visible without forcing connections.

Tests cover all published states, disabled/empty snapshots, unknown and zero
counts, terminal-safe labels, width budgets, availability-first omission,
early events, metadata updates, unchanged first two rows, and shutdown/restart
listener cleanup. After `/reload`, the user confirmed `MCP (0/1) • forgejo-clstb`,
matching the adapter's cached/not-connected status on Pi 1.0.0. Live connected,
reconnect, and catalog-change transitions remain unverified; full effective-scope
and project-override testing awaits supported provenance metadata.

## Existing extension research

Inspected published npm sources, without installing or executing the packages:

| Candidate | Verified behavior | Native MCP compatibility |
| --- | --- | --- |
| [`pi-mcp-adapter` 4.0.0](https://github.com/nicobailon/pi-mcp-adapter) | Publishes footer text under `ctx.ui.setStatus("mcp", ...)`; `mcpFooterStatus` supports `full`, `compact` (`MCP connected/enabled`), and `off`. Also publishes per-server names, states, and tool counts through `pi-mcp-adapter/status/v1`. | Status comes from the adapter's own connection manager, not Pi's native runtime. Its snapshot lacks user/project scope. |
| [`pi-powerline-footer` 0.19.0](https://github.com/nicobailon/pi-powerline-footer) | Displays published extension statuses; custom items can select the `mcp` status key and place it in a footer segment. | Generic display support only: no dedicated MCP collector in the inspected source. Requires a status publisher such as the adapter. |
| [`pi-footer` 0.5.1](https://github.com/wobondar/pi-footer) | Has configurable multi-line layout and a `Pi Extension Status` widget that reads a chosen status key. Also accepts generic event-widget values. | No dedicated native MCP collector found. Can display adapter-published `mcp` text, but cannot obtain native connections on its own. |

Source locations checked: adapter `mcp-status.ts`, `types.ts`,
`init.ts:updateStatusBar`, and `utils.ts:formatMcpFooterStatus`; Powerline
`segments.ts`; pi-footer `src/widgets/core/external-status.ts`. The READMEs
confirm the published status/display contracts. This was a focused source review,
not a complete security audit or live compatibility test.

That earlier review found display components for **adapter-managed MCP status**,
but no drop-in status source for Pi 0.99.2's native MCP runtime. We subsequently
reviewed adapter 5.0.0 and approved adopting it with native MCP disabled
(since upgraded to 7.0.1). The
current plan is to extend our existing footer using the adapter's public feed,
not to wait for a native Pi status API.

## Historical native status API blocker

Inspected deployed Pi 0.99.2: native MCP retains connection states, enabled
flags, effective scopes, and discovered tools internally, but exposes no
read-only snapshot or change subscription to other extensions. The public
`pi.getMcpServers()` lists extension registrations only, not file-configured
servers or live status. `mcp_servers_change` concerns registrations and marks
its handler as a connection owner; it is not a status notification.

Native states are `connecting`, `connected`, `disconnected`, `needs-auth`,
`failed`, and `closed`. Only `connected` belongs in the available group. Native
`global` scope maps to the selected `u:` label; `project` maps to `p:`. Handling
extension-registered servers needs an explicit scope label too.

This blocker applied to the native backend and motivated evaluating adapters.
The setup now selects adapter 7.0.1, whose status snapshot/change feed avoids
an upstream Pi API change. Do not infer status from registered tools or scrape
credentials. The adapter's snapshot still lacks user/project scope: research a
supported provenance source or upstream snapshot extension before claiming
accurate `u:`/`p:` labels. Lazy cached/not-connected servers are usable on demand,
not necessarily failures; preserve the chosen availability-first priorities.

## Requirements and investigation

- [x] Map adapter connected, cached, not-connected, failed, needs-auth, blocked,
  and disabled states into the selected layout. Distinguish unavailable status data from an
  actual disconnected server; unknown totals must not be fabricated.
- [ ] Use the adapter's public status events for connection/tool-list changes
  and resolve the missing scope/provenance metadata. Verify compatibility with the deployed Pi version and the repository's
  development pin; do not scrape logs or read authentication files.
- [x] Implement the third row (without unsupported scope prefixes) without altering the existing two-row
  content and alignment. Apply availability-first truncation for many servers
  and narrow terminals.
- [x] Subscribe for connection changes, reconnects, tool-list changes, and `/reload` (cached-state TUI validation passed; other live transitions pending).
  Rendering must not connect servers, run credential commands, or invoke tools.
- [x] Keep endpoints, tokens, headers, raw error details, and other sensitive
  configuration out of the footer. Use short, sanitized status labels.
- [ ] Test no enabled servers, connected/unavailable groups, unknown counts,
  user/project scope and overrides, tool-list updates, multiple servers, and
  narrow layouts that drop unavailable names before connected details.

Extend the existing [status-footer architecture](../../docs/status-footer-adapters.md)
and [status-line requirements](../../docs/FEATURES.md#status-line). See the
[task index](TODO.md) for approval constraints.
