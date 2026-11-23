# Settings merge

The former `TODO.md` settings-deployment item is complete: `scripts/install.sh` merges the managed keys from `contents/settings.json` rather than replacing destination settings. Existing `enabledModels` and `modelThinkingLevels` remain machine-local; `lastChangelogVersion` is never deployed. Dry-runs show key names, and changed destinations are backed up before an atomic write. Covered by `tests/install.test.ts`.
