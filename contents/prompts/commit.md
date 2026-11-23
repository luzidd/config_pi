---
description: Commit one coherent change, or split all changes into scoped commits
argument-hint: "[all]"
---

# Commit

Create Git commit(s) for the current repository.
Mode: ${1:-single}.

Only `single` (no argument) and `all` are supported; if another argument was provided, ask what to commit instead of guessing.

---

Before committing, inspect `git status --short`, staged and unstaged diffs, and relevant untracked files. Review what each change does and why, check `git diff --check` and `git diff --cached --check`, and run the most relevant available checks. Do not include secrets, generated files, or unrelated changes. Never use `git add -A`, discard user changes, amend existing commits, or push unless separately requested.

For **single** mode (`/commit`): identify one coherent feature, fix, or other scoped change and commit only its files or hunks. If several unrelated groups exist and there is no obvious single group, ask which to commit. Leave the rest untouched.

For **all** mode (`/commit all`): partition all appropriate uncommitted changes into coherent groups. Create a separate commit for **each unrelated group**, including its associated tests and documentation. Do not make one catch-all commit or split a single feature into arbitrary file-by-file commits. If changes cannot be separated safely, stop and ask rather than mixing them.

Stage only the intended paths or hunks for each commit; account for anything already staged. Review `git diff --cached` immediately before committing to ensure the index contains only that group. If pre-staged changes belong to another group, preserve them and ask for guidance if you cannot separate the index safely. Use a Conventional Commits subject (for example, `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, or `chore:`, with an optional scope), followed by a detailed body explaining the change, motivation, and relevant verification. Avoid vague subjects and mega commits.

Read the `committing` skill for Conventional Commits, structured bodies, and mandatory cryptographic signing; see [its template](../skills/committing/SKILL.md). Always create commits with `git commit -S` and verify each with `git verify-commit HEAD`. If signing or verification fails, stop; never fall back to an unsigned commit.

After each commit, inspect status and the new commit; in `all` mode continue until every safe, intended group is committed. Report commit hashes, subjects, checks run, and any changes intentionally left uncommitted. If there is nothing to commit, say so without creating an empty commit.
