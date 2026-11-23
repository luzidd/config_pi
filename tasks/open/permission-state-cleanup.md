# Verify permission-state cleanup after interrupted calls

Investigation only; see the [task index](TODO.md) for approval constraints.
Source: the 2026-11-23 extension review.

## Unverified concern

The bridge clears `calls`, `approvedCalls`, and `skipResultReview` on
`tool_result` or session shutdown. The earlier review asserted that interrupted
calls leak entries, but did not demonstrate a lifecycle path without a result
event. Establish whether the concern is real before adding cleanup machinery.

## Investigation and acceptance criteria

- [ ] Trace the pinned Pi lifecycle for denial, validation failure, tool errors,
  cancellation before/during execution, and aborted nested calls. Record whether
  each path emits `tool_result` and when extension handlers observe it.
- [ ] Use harmless fixtures to inspect retained bridge state after settlement,
  including nested parent/child IDs and queued reviews. Verify shutdown/reload
  clears state without carrying approvals into another session.
- [ ] Repeat interruption cases to distinguish bounded in-flight state from
  cumulative retention. If no leak reproduces, record that evidence and close
  the concern without adding speculative expiry timers.
- [ ] If retention reproduces, propose cleanup at a supported terminal lifecycle
  boundary. Test that active calls retain needed approval/review state and that
  abandoned IDs cannot accidentally authorize later calls.

Do not infer an execution bypass from retained records alone. Coordinate nested
review semantics with the [container boundary review](mcp-permission-integration.md).
