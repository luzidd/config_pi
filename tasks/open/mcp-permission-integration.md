# Verify MCP adapter permission integration

Research only; see the [task index](TODO.md) for approval constraints.
Source: [developer notes](../../notes/pi-improvements.md).

The notes cite permission-system 38.0.0 support for proxy server/tool arguments
and `permission.mcp` matching. The current [integration plan](mcp-integration.md)
records permission-system 42.2.0 and adapter 7.0.1. Historical source inspection
is not proof of current deployed behavior or complete approval coverage.

- [ ] Reconfirm deployed and pinned versions; review the exact matching and
  approval implementations and supported configuration before proposing changes.
- [ ] Map proxy calls, direct tools, discovery/search/describe, internal/UI calls,
  and connection/credential commands to the gates that actually cover them.
- [ ] Test `permission.mcp` exact and wildcard allow/ask/deny behavior, server/tool
  target extraction, session scopes, and result-review boundaries with harmless
  fixtures. Keep credential contents and private logs out of test artifacts.
- [ ] Identify where bridge and adapter consent overlap, and which obligations
  must be coordinated for [one approval](../done/approval-deduplication.md).
- [ ] Record verified cases, gaps, version constraints, and any upstream work;
  distinguish source review from runtime tests and a security audit.

## Container permission boundaries

Follow-up from the 2026-11-23 extension review. The bridge currently defers
approval of `codemode` and MCP tool dispatches to nested tool calls, and reviews
only the model-facing outer result. An outer result review is not authorization
for side effects that already happened. Treat complete nested execution coverage
as a hypothesis to verify, not an adapter guarantee.

- [ ] Exercise harmless proxy, direct-tool, and codemode fixtures; verify the
  actual side effect cannot occur before the applicable allow/ask/deny gate.
- [ ] Test unknown tools, validation errors, dispatch failures, and dispatches
  with no nested event. Distinguish harmless error returns from execution that
  bypasses authorization, including internal/UI paths and script model APIs.
- [ ] Test multi-level nesting and multiple sibling calls with mixed decisions.
  Choosing "Approve without result review" for one nested operation must not
  silently exempt unrelated sibling output or synthesized outer content. Define
  the intended scope before changing propagation or approval UI.
- [ ] Verify edited, withheld, and unmodified outer results, including structured
  content; nested results must not create duplicate model-facing reviews.
- [ ] Record an explicit boundary matrix and propose fail-closed handling for any
  demonstrated execution bypass. Keep source evidence, automated fixtures, and
  live verification clearly separated.

Use existing support before designing another mechanism. No package changes,
blanket permission grants, native-MCP enablement, or credential migration are
approved by this research task. Validate [approval details](../done/mcp-approval-details.md)
against the actual operation, not synthetic identifiers alone.
