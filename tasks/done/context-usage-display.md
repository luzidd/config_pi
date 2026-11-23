# Absolute and percentage context usage

Completed on 2026-10-10; see the [task index](../open/TODO.md) for remaining work.
Source: [developer notes](../../notes/pi-improvements.md).

Implemented and deployed via the installer, with formatter/rendering regression
tests. On 2026-10-10, the user confirmed the live layout after `/reload`:
`144.1K / 272K (53.0%)`, with model/thinking labels and both other rows retained.
Automated boundary, model-change, post-compaction-value, and narrow-width checks
passed. The footer reads `ctx.getContextUsage()` directly; formatter tests verify
its supported values and the user confirmed the live presentation. A separate
raw-value diagnostic was judged redundant for this formatting-only task.

Replace `4.7% / 272K` with used tokens, capacity, and percentage:

```text
gpt-6.1-sol • medium │ 12.7K / 272K (4.7%)
```

- [x] Identify the existing footer's context-usage source and confirm what its
  token count represents. Do not confuse context occupancy with cumulative
  billing or cache usage, or derive a precise count from a rounded percentage.
- [x] Format used tokens and capacity consistently, with the percentage in
  parentheses. Define rounding and unknown/unavailable-value behavior.
- [x] Preserve model/thinking labels, alignment, and other footer rows.
- [x] Test zero, unknown, near-limit and over-limit values, model/context-window
  changes, compaction updates, and narrow terminal widths. Automated tests cover
  these API-value transitions, including simulated post-compaction unknowns;
  this does not claim to test Pi's compaction implementation itself.
- [x] Verify rendering against supported API values in regression tests and
  confirm the live presentation. No separate live raw-value capture was performed.

Related: [MCP footer presentation](mcp-footer-presentation.md). These are separate
formatting changes; neither authorizes changing token accounting.
