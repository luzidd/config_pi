# Automatic temporary workspace extension

Replace manual temporary-directory setup with a harness-managed extension that
creates a private project/session workspace automatically. Follow the existing
[temporary workspace convention](../../contents/AGENTS.md/default.md#temporary-workspaces)
rather than creating scratch files directly in `/tmp`.

Planning only; implementation and installation require approval.

## Directory and lifecycle requirements

- [ ] Create the workspace at session startup, before tools need it, using a
  supported extension lifecycle hook. Do not create directories merely because
  the extension factory was loaded.
- [ ] Use a layout such as
  `${TMPDIR:-/tmp}/pi-agent/<project-label>-<cwd-hash>/<session-label>-<session-id>/`.
  Resolve cwd and stable session identity from runtime metadata. Sanitize labels
  and prevent collisions across projects with the same basename; use a unique
  fallback when identity is unavailable.
- [ ] Define behavior for `/reload`, resume, new sessions, forks, cwd changes,
  and session renaming. Keep a workspace stable within a session; a label-only
  rename must not invalidate existing paths. Define how concurrent processes
  using the same session avoid file collisions.
- [ ] Create directories with mode `0700`, verify ownership and containment,
  and reject unsafe existing paths or symlinks. Never overwrite another
  project's or session's workspace. Fail explicitly rather than silently
  falling back to loose files in `/tmp`.
- [ ] Define retention and cleanup separately from creation. Do not remove
  files still referenced by running tools, resumed sessions, or the user; never
  recursively clean other sessions' workspaces.

## Environment variable and system prompt

- [ ] Expose the absolute workspace path as `PI_TEMP_WORKSPACE` automatically,
  without requiring the user or model to export it. Verify which supported APIs
  propagate it to agent `bash`, user shell commands, `pi.exec`, and other child
  processes; document any boundaries where explicit propagation is required.
- [ ] Handle any pre-existing `PI_TEMP_WORKSPACE` deliberately and restore the
  previous environment on shutdown/session replacement where appropriate.
  Do not silently overwrite the user's `TMPDIR`; decide separately whether
  selected subprocesses should receive `TMPDIR=PI_TEMP_WORKSPACE` too.
- [ ] Add the actual absolute path and variable name to the model-facing system
  prompt through a supported extension mechanism, without replacing Pi's full
  built-in prompt. Tell the agent to place its temporary artifacts there.
- [ ] Keep the path and prompt guidance stable across ordinary turns. Refresh
  them on genuine workspace changes without accumulating duplicate blocks or
  rewriting the cached prompt prefix unnecessarily. Do not rely on shell
  variable expansion in model-facing text.
- [ ] Test environment inheritance and prompt exposure, including supported
  interactive/headless modes, workspace changes, and shutdown restoration.
  Avoid claiming that tools which hardcode `/tmp` honor the variable.

## Verification and integration

- [ ] Test creation, reuse, missing metadata, same-basename projects, concurrent
  sessions/processes, reload/resume/fork, cwd/name changes, and narrow failure
  cases such as unwritable roots, ownership mismatches, and symlink attacks.
- [ ] Document configuration, lifecycle, cleanup, and removal. Add installer
  coverage for the tracked extension without committing runtime directories.
- [ ] Update global instructions to prefer the harness-provided path once the
  extension exists; retain a clearly documented manual fallback when absent.

See the [task index](TODO.md) for approval constraints. This task does not
authorize an extension implementation, environment changes, or temp-file
migration/cleanup.
