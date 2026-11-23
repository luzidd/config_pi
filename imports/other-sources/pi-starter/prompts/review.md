---
description: Review current working-tree changes without editing
argument-hint: "[focus]"
---
Review the current working-tree changes. Start with `git status --short`, `git diff --check`, `git diff`, and `git diff --cached`. Inspect surrounding code only where needed. Focus on ${@:-correctness, regressions, and security}. Do not modify files. Report actionable findings with file locations, ordered by severity. If there are no findings, say so and mention any verification gap.
