---
description: Upgrade the Pi CLI or reviewed, pinned Pi packages
argument-hint: "[pi|packages]"
---
Update this Pi setup.
Mode: ${1:-unspecified}.
Arguments: ${@:-none}.

Proceed only when there is exactly one argument, `pi` or `packages`. With no argument, ask which mode to use. For any other or extra argument, ask instead of guessing. Keep the two modes separate: never use `pi update --all` here.

Before changing anything, inspect `git status --short`, staged and unstaged diffs, the relevant repo pins, and installed versions. Preserve unrelated work, credentials, and machine-local settings. Review the exact target versions, release notes, peer dependencies, and security/permission implications before installing. If a change is incompatible or cannot be reviewed safely, stop and explain the decision needed. Do not commit or push unless separately requested.

For **pi** (`/update pi`): compare `pi --version` with the latest stable `@earendil-works/pi-coding-agent` release. Review the upstream changelog, then update only Pi itself with `pi update` if appropriate; do not update packages or enable new tools. Align this repo's Pi development dependency in `package.json` and `package-lock.json` to the tested CLI version using an exact pin and `npm install --ignore-scripts` when needed. Run typecheck and tests, review the diff for unrelated dependency churn, and report any compatibility concerns. An active Pi process may need a restart to use the new CLI.

For **packages** (`/update packages`): compare each `contents/settings.json` package pin with the npm `latest` stable tag (and any other declared package sources), the deployed settings, and actual installed package manifests. `pi update --extensions` only reconciles existing pins; it does **not** upgrade pinned versions. Review each candidate's changelog and dependency requirements before changing its exact source pin. Update matching development dependencies, lockfile, installation instructions, and version-specific tests only where needed. Run `npm install --ignore-scripts` and the relevant checks. Preview `./scripts/install.sh --dry-run` against the deployed agent directory; proceed only if it changes the intended settings and files, preserving its backup. Then apply the installer and run `pi update --extensions --no-approve` to reconcile global packages. Verify the **actual** versions in `<agent-dir>/npm/node_modules` (for example with `npm ls --depth=0 --prefix <agent-dir>/npm`), not just Pi's "Updated packages" message or `pi list`; wait and recheck if installation is still in progress. Do not silently change unrelated project-local packages or Pi itself.

Report versions before and after, checks run, backup location when applicable, any packages already current, changes deliberately left alone, and whether `/reload` or a restart is needed. If everything is already current, report that without editing files.
