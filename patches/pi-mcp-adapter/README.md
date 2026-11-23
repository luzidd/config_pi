# pi-mcp-adapter 7.0.1: deferred startup status

This reviewed local patch publishes the existing `pi-mcp-adapter/status/v1`
snapshot during deferred session startup, before any MCP command/tool is used.
It does not initialize the runtime, connect servers, resolve credentials, or
change approval/authentication settings.

## Scope and provenance

- Upstream: `pi-mcp-adapter` **7.0.1**, npm release, MIT, Nico Bailon.
- Files: `index.ts` and `mcp-status.ts` only. The Pi extension loads these TS
  sources; compiled public exports and the CLI are intentionally unchanged.
- `7.0.1-startup-status.patch` contains the change; the adjacent JSON manifest
  pins the patch and both original/patched files by SHA-256.
- Startup uses the effective configuration already selected by the adapter.
  The existing deferred branch rejects project-server configurations that need
  runtime trust admission. It retains the runtime-generation guard.
- Valid cache entries use the upstream `isServerCacheValid` policy, including
  identity, TTL, private-cache, and failed-discovery checks. Missing, invalid,
  or malformed tool arrays are not reported as cached.
- The snapshot contains names, states, disabled flags, and catalog counts only.
  Connections and direct runtime counts are zero at this deferred stage. No
  scopes/provenance, definitions, headers, errors, or credentials are emitted.
- The startup snapshot follows the adapter's empty shutdown snapshot, restoring
  the passive footer after reload. Empty/disabled configurations still hide it.

## Check and apply

From this repository, with the pinned package already installed:

```bash
node scripts/patch-mcp-adapter.mjs --check
node --experimental-strip-types --test tests/mcp-adapter-patch.test.ts
node scripts/patch-mcp-adapter.mjs
node scripts/patch-mcp-adapter.mjs --check
```

Then run `/reload`. Without invoking MCP, the footer should show configured
unavailable servers, for example `MCP (0/2): forgejo-clstb · radius`. This is
configuration/cache visibility, not proof of authentication or connectivity.

On 2026-10-03, the user confirmed that exact row immediately after `/reload`,
before using MCP. This verifies the patched deferred-startup display in the
live setup; reconnect, catalog-change, and scope/override checks remain separate.

Use `--package-dir DIRECTORY` only to select another reviewed installation.
The script checks name/version, rejects symlinked source files and mismatched
or partially patched sources, validates the diff in a private temporary
workspace, then stages and verifies both replacements. It preserves file modes,
rolls back its own changes on failure when safe, and cleans up its scratch files.
`--check` never writes installed package files; reapplication is idempotent.
Stop Pi before reinstalling/upgrading or running concurrent package mutations.
Do not reload while the two-file replacement is in progress.

## Maintenance and removal

The installer does **not** apply this patch automatically. After an explicit
installation/reinstallation of 7.0.1, run the check, focused tests, application,
and verification above again. A reinstall can erase the patch; `--check`
distinguishes `ready to patch` from `already patched`.

An upgrade must fail the version guard. Review the new release and upstream
fix status before adapting anything; never copy this patch forward blindly.
When upstream ships equivalent startup publication, remove the patch bundle,
application script, associated tests/docs, and use the reviewed release.
To remove the local patch early, explicitly reinstall the original pinned
package rather than reversing an unfamiliar or modified file.

Tests run the actual added snapshot helpers with stubbed existing cache
validation and an isolated event bus (no MCP runtime or network), plus synthetic
package fixtures for application guards. They do not constitute a full adapter
security audit or a live reload test. The upstream MIT notice is in `LICENSE`.
