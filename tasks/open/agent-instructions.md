# Selectable global instructions and system prompts

- [ ] Curate reviewed global `AGENTS.md` variants in `contents/AGENTS.md/` for general and specialized use. Keep `default.md` as the baseline; avoid placeholders.
- [ ] Curate complete replacement prompts in `contents/SYSTEM/`. Compare with Pi's built-in prompt; prefer `APPEND_SYSTEM.md` when an addition is sufficient.
- [ ] Design independent catalog selectors with preview, validation, backups, and an option to keep Pi's built-in prompt. Preserve destination choices unless explicitly changed; never bulk-install catalogs.
- [ ] Define selection persistence, switching, and restoring defaults. Document global context versus system-prompt replacement and trusted project `.pi/SYSTEM.md` precedence.
- [ ] Add installer tests for choosing, switching, reverting, dry-run, and preserving local files; document `/reload` after changes.

See the [catalog layout](../../docs/repository-layout.md). Do not auto-install
unfinished variants or conflate global `AGENTS.md` with system-prompt replacement.
