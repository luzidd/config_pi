# Concise read result-review layout

Completed on 2026-10-10; see the [task index](../open/TODO.md) for remaining work.
Source: [developer notes](../../notes/pi-improvements.md).

Implemented and deployed for `read` only, with regression coverage for
headers, redaction, withholding, exemptions, and exact-call bypass. Pi's editor
still renders its configured action/keybinding hints. On 2026-10-10, the user
confirmed the live read dialog: the concise heading, tool/call identity, actual
input, result summary, and keybindings below the editor appeared as intended,
without duplicate instructions. Other tools retain their existing headers.
The remaining checks passed against the pinned Pi 1.0.0 editor itself: long
identifiers and wrapped/truncated input, empty and 2,000-line results, widths
of 24/40/80/160 columns, submit/newline/cancel key routing, and Ctrl+G round-trip
through a local synthetic editor. Non-text and non-TUI results remain withheld.
No production code or permission policy was changed for these final checks.

## Desired presentation

```text
Tool result review

Tool: read (<call-id>)
Input: {"path":"example.ts","offset":1}

Result: 112 lines
```

- [x] Replace the verbose heading and `Tool call:` label with the example above.
- [x] Remove duplicated submit/cancel/external-editor instructions from the
  header when the editor already displays the available actions and keybindings.
  Verify discoverability in every supported review mode before removing hints.
- [x] Preserve call identity, actual input, result summary, and editable result
  content. Keep release, withholding, redaction, and cancellation semantics.
- [x] Test long paths/IDs, wrapped input, empty/large results, narrow terminals,
  keyboard actions, and any read-result types using a different renderer.
- [x] Verify existing exemptions and exact-call result-review bypass behavior
  are unchanged; this is a presentation task, not a policy change.

Related: [tool-call and individual-edit review](../open/tool-call-editing.md) and
[tall dialog flicker](../open/approval-dialog-flicker.md). Editing a tool result remains
separate from editing a pending tool call.
