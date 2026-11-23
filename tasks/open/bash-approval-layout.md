# Numbered multiline bash approval commands

Planning only; see the [task index](TODO.md) for approval constraints.
Source: [developer notes](../../notes/pi-improvements.md).

## Desired presentation

```text
Tool call approval (Rule: *)

Tool: bash

command:
1 echo 1
2 echo 2
3 echo 3

  Deny
  Allow once
  Edit
  Approve without result review
```

- [ ] Replace the first-line `Request` and duplicated `full command` labels with
  one complete command display, retaining any meaningful authorization scope.
- [ ] Render subdued line numbers for logical source lines, distinguishing
  wrapped continuations. Numbers must be decoration, never part of execution
  or the editable command; preserve comments, blank lines, and heredocs.
- [ ] Integrate **Edit** through [tool-call editing](tool-call-editing.md), with
  fresh target classification and approval after any argument change.
- [ ] Preserve allow/deny semantics and the separate exact-call result-review
  bypass. Keep arguments other than the command inspectable when relevant.
- [ ] Test multiline/long/wrapped commands, control characters, narrow widths,
  cancel/edit flows, and byte-identical executed commands when not edited.
- [ ] Check large dialogs against the [flicker investigation](approval-dialog-flicker.md)
  using harmless echo calls; command content and choices must remain reachable.
