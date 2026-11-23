# Configurable MCP footer colors and formatting

Completed on 2026-11-22; see the [task index](../open/TODO.md) for remaining work.
Source: [developer notes](../../notes/pi-improvements.md).

## Goal

Make connected servers subtly green rather than uniformly grey, and read MCP
state colors from a JSON configuration file. Use this presentation:

```text
MCP (1/2): radius(111) · forgejo-clstb
```

Separator formatting is implemented and deployed with regression tests;
the user confirmed `MCP (0/2): forgejo-clstb · radius` after `/reload` on
2026-10-10. The other footer rows remained intact. Configurable colors are
implemented: `extensions/status-footer/config.json` sets `mcp.summary`,
`mcp.connected`, and `mcp.unavailable` from validated theme tokens, defaulting
to dim/success/dim. Live verification on 2026-11-22 showed a connected `forgejo-clstb(163)` in
green with unavailable entries and both other rows unchanged.

## Scope and acceptance criteria

- [x] Define the configuration path, state-to-color schema, defaults, validation,
  and reload behavior using existing extension conventions. Missing or invalid
  configuration must fall back safely rather than break the footer.
- [x] Use a colon after the aggregate and ` · ` between every server, including
  connected/unavailable boundaries; replace the earlier group bullet design.
- [x] Keep connected/enabled totals, connected tool counts (including unknown
  counts), subdued unavailable names, and availability-first truncation.
- [x] Test configured/default colors, invalid values, mixed states, empty and
  unknown snapshots, narrow widths, and terminal-safe names.
- [x] Verify readability with the selected theme and preserve both other rows.
  Confirmed live; automated width checks also pass.

Extend the [existing MCP footer](../open/mcp-footer-status.md), not a second status
collector. Rendering must remain passive; do not connect servers or read
credentials. Scope prefixes still depend on supported provenance metadata.
