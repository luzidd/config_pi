# Repository layout

`contents/` contains files intended for Pi's agent directory. The installer copies only tracked files from its supported resource locations; it does not deploy repository documentation, imports, tests, or tasks.

```text
contents/
  AGENTS.md/       Candidate global instructions; default.md is the current baseline
  SYSTEM/          Candidate replacement system prompts (not installed by default)
  extensions/      User extensions and their tracked configuration
  system-appends/  Selectable plain-Markdown system prompt sections
  system-append-defaults.json  Ordered defaults for new sessions
  prompts/         Slash-command prompt templates
  skills/          Agent Skills (each skill in its own directory with SKILL.md)
  settings.json    Managed settings template; destination-local keys remain local
  mcp.json         Pi-format server baseline; existing local values and servers are preserved
  mcp-adapter.json Adapter defaults; local settings and server definitions are preserved
  todo.json        Configuration for the todo extension

.pi/prompts/       Project-trusted prompt templates (update.md stays repo-local)
docs/              Design and usage documentation
imports/
  dumps/           Local diagnostic dumps (ignored, never installed)
  other-sources/   Reference material (never installed)
patches/           Reviewed version-specific package patches (explicit application)
scripts/           Installer and development tools
tasks/
  open/            Work to review and implement
  done/            Completed planning records
tests/             Regression tests
```

`contents/AGENTS.md/` and `contents/SYSTEM/` are catalogs, not Pi resource paths.
The installer deploys only `contents/AGENTS.md/default.md` as
`<agent-dir>/AGENTS.md`. Pi recognizes `<agent-dir>/SYSTEM.md` as a replacement
system prompt; the catalog is not installed. Variant selection is
[planned](../tasks/open/agent-instructions.md); do not concatenate candidates.

`.pi/prompts/update.md` requires project trust and `/reload`; it is not installed
globally. See [installation](../README.md#review-and-install-the-configuration)
for supported sources, backups, and settings ownership. The template selects
[pi-mcp-adapter with native MCP disabled](../README.md#mcp-servers). Keep credentials and
generated dumps out of Git. System append selections live in
`<agent-dir>/system-append-state/` and stay machine-local; see
[system appends](../README.md#system-appends).
