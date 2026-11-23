---
name: committing
description: Use this skill when creating Git commits, drafting or reviewing commit messages, or making commit bodies easier to read, including /commit and /commit all requests and requests to record completed work in Git. Require Conventional Commits, structured readable bodies, and cryptographic signing of every new commit, even if the user does not explicitly mention these conventions. Do not use for status, diff, history, or other Git operations alone that do not involve producing or evaluating a commit message.
---

# Committing

Use this format for each coherent, authorized commit. Formatting guidance does
not authorize committing, amending, or pushing. Do not rewrite existing commits
just to apply this template unless the user explicitly approves.

## Template

```text
type(scope): concise description

Why:
- Problem or motivation.
- Relevant constraints.

Changes:
- Main implementation change.
- Associated tests and documentation.

Verification:
- Checks run and results.
- Manual validation, if applicable.

Limitations:
- Remaining risks or unverified behavior.
```

## Conventional Commits

- Use `type(scope): description`, omitting `(scope)` when it adds no value.
  Use `feat` for a new feature and `fix` for a bug fix; other common types are
  `docs`, `refactor`, `test`, `build`, `ci`, `perf`, and `chore`.
- Choose a short scope identifying the affected component, not a file list.
  Keep the subject descriptive and aim for at most 72 characters.
- Mark actual breaking changes with `!` after the type or scope, such as
  `feat(api)!: remove legacy endpoints`, and explain the incompatibility in a
  `BREAKING CHANGE: ...` footer after the body. Do not mark ordinary updates
  as breaking changes without evidence.
- Place any relevant trailers after the body, separated by a blank line.

## Writing rules

- Leave a blank line after the subject and between body sections. Wrap body
  prose around 72 characters; keep paths, URLs, and identifiers intact.
- Use short bullets with one idea each, not long prose paragraphs. Explain why
  the change is needed rather than merely repeating the diff.
- Replace template placeholders with facts about this commit. Omit irrelevant
  sections instead of adding empty headings or filler.
- Report only checks actually run and their results. Distinguish checks on the
  committed scope from checks on the combined worktree containing other changes.
- Separate automated checks, observed manual behavior, and unverified behavior.
  Do not describe a source review as a runtime test or complete security audit.
- Keep credentials, private logs, and sensitive machine-local details out of
  messages. Mention limitations directly without copying raw sensitive output.

## Mandatory signing

- Create every commit with explicit cryptographic signing: `git commit -S`
  (or `--gpg-sign`), using the user's configured GPG or SSH signing setup.
- A `Signed-off-by` trailer or `git commit -s` is not a cryptographic signature
  and does not satisfy this requirement.
- If signing is unavailable, denied, or fails, stop and ask the user to resolve
  it. Never fall back to an unsigned commit, disable signing, or bypass review.
- Do not generate keys, read private key files, or change signing configuration
  without separate authorization.
- After each commit, run `git verify-commit HEAD` before reporting it complete.
  If verification fails, report the failure and stop; do not automatically
  amend, recreate, or continue committing.
