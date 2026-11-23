# Preserve literal paths in permission classification

Planning only; see the [task index](TODO.md) for approval constraints.
Source: the 2026-11-23 extension review.

## Suspected issue

`stringList()` in `contents/extensions/permission-bridge.ts` splits string inputs
on semicolons. For tools accepting a literal filename, `a;b.txt` may therefore
be classified as two targets instead of the path the tool actually accesses.
Confirm each tool's contract before deciding which parsing is incorrect.

## Investigation and acceptance criteria

- [ ] Inspect scalar and array path/URL contracts for supported tools, including
  any documented selectors or multi-target syntax. Do not apply shell parsing
  to literal path inputs.
- [ ] Add failing regression cases for literal semicolons, spaces, scalar paths,
  and path arrays. Verify extraction, canonicalization, displayed targets, and
  session target/scope decisions against the actual accessed file.
- [ ] Propose the smallest contract-specific parsing change. Preserve legitimate
  multi-target support where a tool explicitly provides it; do not weaken
  protected-path denials or introduce broader session grants.
- [ ] Test supported path selectors and outside-cwd/symlink cases to ensure the
  fix does not silently alter authorization scope.

Related: [grep approval scopes](grep-approval-layout.md). This task concerns
classification correctness, not argument editing or a dialog-layout redesign.
