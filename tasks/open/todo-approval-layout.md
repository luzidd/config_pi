# Todo approval layout and result-review applicability

Planning only; see the [task index](TODO.md) for approval constraints.
Source: [developer notes](../../notes/pi-improvements.md).

## Desired presentation

```text
Tool call approval (Rule: todo)

Tool: todo

input: with input {"op":"done","task":"Example task"}

  Deny
  Allow once
  Edit
```

- [ ] Put the matched rule in the heading, show the actual todo arguments, and
  remove the redundant `Request: todo` field.
- [ ] Integrate **Edit** with the existing [argument-editing plan](tool-call-editing.md).
  Editing must return to authorization, not execute or implicitly approve.
- [ ] Verify the current todo implementation's input/output sources and existing
  result-review exemption. The user expects internal task bookkeeping not to
  require result review; do not generalize this assumption to other tools.
- [ ] Omit the result-review bypass choice when review is not applicable. If
  fulfilling the desired behavior requires changing policy, document that
  separately for approval rather than silently changing exemptions.
- [ ] Test all todo operations, long task names, edit/cancel paths, execution
  exactly once, and consistency between displayed actions and effective review.

This task refines presentation and assesses applicability; it does not authorize
blanket allow rules or removal of review for environmental tool outputs.
