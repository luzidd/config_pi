---
description: Research a topic and report evidence, trade-offs, and recommendations
argument-hint: "[topic]"
---

# Research

Research this topic:
${@:-The current task or question in the conversation.}

If the topic or intended decision is unclear, ask one focused question before proceeding. Identify what needs to be learned and keep the investigation scoped to that goal.

---

Start with relevant repository files, existing design, tests, and local documentation. Use web research when external evidence or current information is needed; prefer official documentation, source code, release notes, and other primary sources. Never send private repository content, logs, credentials, or sensitive details to external services. Use public, generic search terms instead.

Evaluate sources rather than merely collecting them. Check versions, dates, applicability, and conflicting claims. Distinguish verified facts from inferences and unresolved questions. Do not invent citations or imply a behavior was tested when it was only documented. Stop when the evidence is sufficient for the decision; avoid repetitive searches and unrelated exploration.

Report:
- A concise answer or recommendation.
- Key findings with links or local file references supporting important claims.
- Relevant options and their trade-offs, including compatibility and risks.
- Remaining uncertainty and concrete next steps or checks.

Keep the report proportional to the topic; do not duplicate the same explanation across sections. Research only: do not edit project files, install packages, change configuration, commit, or deploy unless separately requested. If an experiment needs mutations, propose it and ask first.
