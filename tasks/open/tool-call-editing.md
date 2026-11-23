# Tool-call and individual-edit review

Planning only; see the [task index](TODO.md) for approval constraints.
Argument editing changes a pending call's input; individual-edit review controls
which file-content changes to accept. Preserve editing/redaction of raw tool
input and output while researching both workflows.

- [ ] Implement argument editing only after the proposal below is approved.
- [ ] Research accepting or rejecting individual `edit` changes, as in VSCode.
  Consider a **Review individual edits** option in the approval dialog.

## Related presentation tasks

The [todo](todo-approval-layout.md), [bash](bash-approval-layout.md), and
[grep](grep-approval-layout.md) dialog tasks request an **Edit** action. They
should share the argument-editing workflow below, including reauthorization,
not implement independent bypasses. Coordinate with
[duplicate approval handling](../done/approval-deduplication.md). The
[completed read result-review layout](../done/read-result-review-layout.md) is presentation-only
and remains distinct from editing pending arguments.

## Argument-editing proposal

Offer editing only within the existing approval dialog, when the pending call's
ID and input are available. Do not add an always-on editor, slash command, or
global pre-execution prompt.

### Interaction

1. Add **Edit tool call** alongside the existing allow/deny choices.
2. Open Pi's local editor with the current arguments as JSON. Keep the tool name fixed.
3. On a valid edit, mutate the existing `event.input` object in place, then return to approval. Editing must not execute or implicitly approve the call.
4. Recompute and display targets from the edited arguments. Reapply all permission rules, including session denials and protected-path rules; never approve stale targets.
5. Require explicit approval after editing. Session-scoped approval applies only to the edited target/scope shown in that confirmation.
6. On cancellation, discard the draft and return to the original arguments. Invalid JSON, a non-object root, or an unsafe edit must preserve the original input, show a warning, and return to approval without execution.
7. Preserve the [result-review policy](../../docs/FEATURES.md#tool-result-review-gate), including exempt tools and the separate exact-call bypass choice.

### Safety and verification

- Keep the current `toolCallId` and tool name.
- Do not log or persist argument contents. Audit logs may record the edit and tool name, not the JSON.
- Limit editing to the existing TUI approval path; preserve non-interactive behavior.
- Serialize editor interactions if concurrent approval flows would overlap.
- Test option visibility only for editable calls, edit then re-prompt, target reclassification and reauthorization, protected-target denial, cancel/invalid JSON preserving input, and unchanged result review.

### API note

This proposal was originally reviewed against Pi 0.87.1, which exposes a
pre-execution `tool_call` event. Revalidate its behavior against the current
1.6.0 development pin before implementation.
`ToolCallEventResult` supports blocking; argument changes require in-place
mutation of `event.input`. The bridge captures this object by `toolCallId`,
so preserve its identity for authorization and execution.
