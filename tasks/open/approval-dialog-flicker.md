# Investigate tall approval dialog flicker

Planning only; see the [task index](TODO.md) for approval constraints.
Source: [developer notes](../../notes/pi-improvements.md).

## Reported behavior

When an approval prompt exceeds an unknown height, the conversation briefly
jumps to an earlier message. Zooming out avoids the symptom once the prompt
occupies less screen space. The cause is unconfirmed.

## Investigation and acceptance criteria

- [ ] Use a harmless bash call containing thirty literal lines, `echo 1` through
  `echo 30`, as an initial reproducer. Vary line count and wrapping independently;
  do not substitute a compact loop when testing input-dialog height.
- [ ] Record Pi/extension/terminal versions, viewport rows and columns, zoom,
  history position, prompt height, and whether duplicate dialogs are involved.
- [ ] Distinguish opening, resizing, selection changes, result review, and closing;
  trace dialog/TUI viewport behavior before choosing the component to change.
- [ ] Propose the smallest fix with scrolling or height bounds where appropriate;
  never hide approval options or make long command content inaccessible.
- [ ] Add focused regression coverage and manually verify short/tall prompts,
  narrow/wide terminals, resize, cancel/approve, and stable conversation position.

The thirty-line call was executed during discussion, but no successful
reproduction or diagnosis was reported. Do not mark this issue verified yet.
Related: [bash presentation](bash-approval-layout.md) and
[duplicate approvals](../done/approval-deduplication.md).
