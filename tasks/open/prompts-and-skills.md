# Curate prompt templates and Agent Skills

- [ ] Add selected recurring requests as Markdown templates in `contents/prompts/`, with clear names, descriptions, argument hints, and examples. Test command discovery and argument substitution after `/reload`.
- [ ] Add selected specialized workflows as portable `contents/skills/<name>/SKILL.md` directories, with routing descriptions and needed references/scripts. Test discovery and `/skill:<name>` invocation after `/reload`.
- [ ] Compare candidates with one-off requests, global `AGENTS.md`, and extensions. Avoid duplicated always-loaded guidance; add executable behavior only when prompts or skills are insufficient.
- [ ] Review content, paths, and scripts for privacy and security. Install only selected resources; test tracked-file copying, including nested skill files.

See [resource roles](../../README.md#prompt-templates-skills-and-instructions)
and the [layout guide](../../docs/repository-layout.md). Detailed Pi references:
`docs/prompt-templates.md` and `docs/skills.md` in the installed Pi package,
not this repository.
