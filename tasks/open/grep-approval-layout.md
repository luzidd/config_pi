# Grep parameters and filesystem approval scopes

Planning only; see the [task index](TODO.md) for approval constraints.
Source: [developer notes](../../notes/pi-improvements.md).

## Desired presentation

Use `Tool call approval (Rule: *)`, followed by `Tool: grep`, then list actual
parameters individually: `pattern`, `path`, `glob`, `ignoreCase`, `literal`,
`context`, and `limit`. Show the filesystem `target` and `parent` separately.

- [ ] Display supplied parameter values faithfully; distinguish omitted values
  from false, zero, empty strings, and effective defaults. Do not add regex
  delimiters that change the apparent pattern or imply literals are regexes.
- [ ] Replace redundant request text with the useful argument and scope details.
  Define labels for file, directory, multiple-target, and default-path cases.
- [ ] Offer Deny, Allow once, Edit, Allow without result review, and scoped
  target/parent session allow/deny choices where the existing policy permits.
- [ ] Make “parent” accurately identify the directory and authorization scope;
  a wording change must not broaden a grant or hide other affected targets.
- [ ] Route **Edit** through [tool-call editing](tool-call-editing.md); reclassify
  edited paths/patterns and reauthorize before execution.
- [ ] Test omitted and explicit flags, long patterns/paths, control characters,
  protected paths, session restrictions, narrow layouts, and unchanged
  result-review semantics (the bypass remains exact-call only).

Related: [duplicate approval coordination](../done/approval-deduplication.md). Consistent
labels should clarify existing controls rather than invent new permission scopes.
