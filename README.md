# Pi agent setup

Versioned configuration, extensions, and prompt templates for [Pi](https://github.com/earendil-works/pi).

## Repository layout

Deployable resources live in `contents/`; project-only prompts live in `.pi/`.
See [the layout guide](docs/repository-layout.md) for the full mapping.
Credentials and runtime state stay out of Git; `contents/auth.json`, local
environment files, and `imports/dumps/` are ignored defensively.

## Prerequisites

Pi requires Node.js 22.19 or newer. This repository uses npm only for extension-development dependencies.

Install the Pi CLI separately using one of the upstream-supported methods:

```bash
# npm
npm install -g --ignore-scripts @earendil-works/pi-coding-agent

# or the official installer on Linux/macOS
curl -fsSL https://pi.dev/install.sh | sh
```

The repository installer intentionally does not install or update the CLI.
It also does not apply package patches. Both installation and dry-run output
list tracked patch guides under `patches/`, with their separate check/apply
instructions. This reminder does not check whether a patch is already applied.

## Review and install the configuration

Inspect `contents/settings.json`, `contents/mcp.json`, `contents/mcp-adapter.json`,
and `contents/AGENTS.md/default.md` first. Preview every filesystem action:

```bash
./scripts/install.sh --dry-run
```

The installer requires a Git checkout. It copies the current global instructions
from `contents/AGENTS.md/default.md`, `contents/todo.json`,
`contents/system-append-defaults.json`, and only tracked, regular files under
`contents/extensions/`, `contents/prompts/`, `contents/skills/`, and
`contents/system-appends/`; it merges `contents/settings.json`, `contents/mcp.json`, and
`contents/mcp-adapter.json`.
Catalogs under `contents/AGENTS.md/` and `contents/SYSTEM/` are not bulk-installed. Untracked
files (including ignored `contents/auth.json`) are not installed. Install into
`${PI_CODING_AGENT_DIR:-~/.pi/agent}`:

```bash
./scripts/install.sh
```

Use a different destination when needed:

```bash
./scripts/install.sh --dry-run --target /path/to/agent-dir
./scripts/install.sh --target /path/to/agent-dir
```

When a destination file would change, the script copies the old file to a
timestamped directory beside the agent directory, such as
`~/.pi/agent.backups/20260924T120000-12345/`. It does not delete untracked
files or stale resources. `settings.json` is merged, not replaced: the repo
manages `theme`, `outputPad`, `externalEditor`, `defaultTools`,
`defaultProjectTrust`, `enableInstallTelemetry`, `steeringMode`, `followUpMode`,
and `terminal.showTerminalProgress`. Repo-pinned packages update matching npm
package names while unrelated installed packages are kept. `enabledModels` and
`modelThinkingLevels` are copied from the repo only when absent in the
destination; existing values (including an empty list) are left alone.
`lastChangelogVersion` and other destination-only settings are never managed.
Template `extensions` entries manage explicit built-in controls by identity:
`-builtin:mcp` replaces a conflicting local built-in MCP selector while keeping
other extension paths and exclusions. Invalid JSON or symlinked settings/MCP
configuration abort before any files are installed. The installer requires
strict JSON, even where the adapter accepts comments. The dry-run lists changed
configuration keys without exposing
values. Inspect it before updating. See [MCP servers](#mcp-servers) for MCP
configuration ownership.

Install the pinned packages declared by `contents/settings.json`:

```bash
pi install npm:@gotgenes/pi-permission-system@42.2.0
pi install npm:@gamaraan/todos-tool@0.3.0
pi install npm:pi-mcp-adapter@7.0.1
```

Run `/reload` in an active session. On first use, run `/login` to configure a
model provider.

## System appends

`extensions/system_appends.ts` reads plain Markdown from
`<agent-dir>/system-appends/`. ADHD is an ordinary append, not a special case.

- `/system-appends` opens a picker. Enter toggles the selected entry;
  Shift+↑/↓ moves it in the prompt order. Esc closes the picker.
  Changes save immediately, and selection stays on the same entry.
- `/system-appends adhd` toggles `adhd.md` directly.
- `/system-appends list` displays the current session's selections.

Changes apply on the next message. Enabled files become separate named system
prompt sections, in array order, so Pi can patch only changed sections.
Filenames must match `[a-z0-9][a-z0-9_-]*.md`; nested paths are not supported.

New sessions snapshot `<cwd>/.pi/system-append-defaults.json` (trusted projects
only), otherwise `<agent-dir>/system-append-defaults.json`, otherwise an empty
list. Defaults use this format:

```json
{"appends": [{"file": "adhd.md", "enabled": true}]}
```

Selections persist in `<agent-dir>/system-append-state/<session-id>.json`.
Resumed sessions keep their selections; forks/clones inherit the parent's saved
state and then change independently. New files appear disabled at the end.
Missing enabled files produce warnings; malformed configuration is reported,
not overwritten. Session state is machine-local and is not installed or synced.
The repository enables the configured system appends by default for new sessions.
The original `adhd.md` remains available but disabled.
Each working-rule section is a separate file, in its original order.

## MCP servers

This setup selects **[`pi-mcp-adapter@7.0.1`](https://github.com/nicobailon/pi-mcp-adapter)**
and disables Pi's built-in MCP extension with `extensions: ["-builtin:mcp"]`.
The adapter owns `/mcp` and `/mcp-adapter`; shell `pi mcp` commands still use
Pi's native implementation. To return to native MCP, remove the adapter package
and the template's disable control, then enable `builtin:mcp` in local settings.

`contents/mcp.json` remains an instance-neutral server baseline. Adapter 7.0.1
reads Pi's user/project `mcp.json` files on Pi ≥0.99, translating supported
fields without rewriting the files. Existing servers need no automatic move;
unsupported per-tool exposure settings are reported, not silently equivalent.
The Pi development dependency is pinned to `1.6.0`; versions below 0.99 do
not get this native-file compatibility. Adapter 7.0.1's optional `pi-ai` peer
accepts `^1.0.0`, so the pinned major is inside its declared range; live
behaviour on 1.6.0 still needs a smoke test.
Native Pi OAuth sign-ins are not automatically shared with the adapter; any
explicit sign-in import needs separate approval.
Later logins and logouts on either backend are not synchronized.

`contents/mcp-adapter.json` holds adapter defaults and an empty server map.
Both files are merged with previews, backups, and atomic mode-`0600` writes.
Only missing defaults and server definitions are added; existing local settings,
complete server definitions, imports, and credentials are preserved. Adapter
settings are seeded per key, so deliberate local overrides win.

The adapter baseline disables URL installation, host-config discovery,
namespace proxy wrappers, scripting, Jev external semantic search, and MCP
model sampling. It requires project-server approval and defers discovery when
metadata is missing. Adapter-side tool approval is off so the permission bridge
is the single consent step (see below). Existing eager/
keep-alive server choices still apply. Shared MCP files are read by the adapter;
review them before first launch. The template itself supplies no servers.

Keep personal servers and authentication references machine-local in
`<agent-dir>/mcp.json` or `mcp-adapter.json`; never commit credentials. Project
`.mcp.json`, `.pi/mcp.json`, and `.pi/mcp-adapter.json` entries require trust and
approval. Adapter override files take precedence over Pi MCP files at the same
scope. Use `/mcp-adapter` to inspect connections and `/reload` after changes.
Startup and credential commands are not sandboxed by tool-call approval.

Use the `mcp` proxy for search/describe/call, or `tool_search` for servers using
search-activated direct tools. Permission-system 42.2.0 derives proxy
permission targets from tool/server arguments; `permission.mcp` remains `ask`.
Adapter `approveTools` is disabled so one call costs one dialog: the permission
bridge owns MCP consent and now shows the server, tool, and `args` it is
approving; a truncated preview adds a **View full arguments** step. Container
tools do not ask: `codemode` and an `mcp` tool dispatch are approved silently
because every nested call they make crosses the same boundary and is gated on
its own. Gateway operations without a dispatch (search, describe, connect,
install, auth) still ask. Nested results go back to the calling tool, so the
dialog reviewers see is the container's result: the script output or the
proxied call's content, never both. Internal
adapter calls that bypass the tool-call boundary are
ungated by that dialog, so keep `permission.mcp` and host trust strict. Our
result-review bridge covers Pi-visible proxy/direct tool
results, not every internal call or UI-originated result. Full live integration
still needs approval/denial/result-review testing; the source review is not a
complete security audit. Adapter status snapshots can support the
[MCP footer row](tasks/open/mcp-footer-status.md). The reviewed
[7.0.1 startup-status patch](patches/pi-mcp-adapter/README.md) publishes a passive
snapshot before first MCP use; apply it explicitly after package reinstallation.

## Radius MCP

Web search and Radius API access now use `https://radius.pi.dev/mcp` through
`pi-mcp-adapter`. The entire deprecated `@earendil-works/pi-radius` package was
removed, including its search tool, API skill, routing, and notice extensions.
The template no longer installs it. Because the installer preserves unrelated
local packages, an older installation still needs explicit removal:

```bash
pi remove npm:@earendil-works/pi-radius@0.1.19 --no-approve
```

For a new setup, add a user-level server with deferred tool discovery:

```bash
pi mcp add radius --url https://radius.pi.dev/mcp --exposure deferred
```

Review an existing `radius` entry first: `pi mcp add` replaces same-named entries.
Keep the definition and authentication machine-local; do not replace the whole
`mcp.json` or copy tokens into it. The current setup uses URL-based MCP
authentication without an `auth.provider` binding to `/login radius`.

Run `/reload`, then `/mcp-auth radius` if the adapter requests a sign-in.
`pi mcp login radius` uses Pi's separate native credential store, not the
adapter's sign-in flow. Do not automatically import or migrate credentials.
Discover and inspect `radius_tools_webSearch_run` through the MCP gateway or
`tool_search`; keep permission approval and result review enabled. Search may
charge organization credits under the selected Radius search policy, and the
server also exposes administration tools: discovery is not approval to use them.

After removal of the provider-auth binding, sequential Radius MCP health and
authenticated-context calls passed on 2026-10-03. Later web searches completed
successfully. The earlier stalled call's cause remains unconfirmed; these
observations are not a complete authentication or permission-boundary audit.

## Develop extensions

Install the pinned development dependencies without lifecycle scripts:

```bash
npm install --ignore-scripts
```

Add TypeScript extensions under `contents/extensions/`, then check them with:

```bash
npm run typecheck
```

Pi loads TypeScript extensions directly; no build output is installed. Add reusable Markdown templates under `contents/prompts/` and task-specific skills under `contents/skills/`. See [the curation task](tasks/open/prompts-and-skills.md) for criteria.

Check local documentation links with Python 3 (also required by the checker
regression tests in `npm test`):

```bash
npm run check:docs
# Or check selected files:
npm run check:docs -- README.md docs/FEATURES.md
```

`scripts/check-doc-links.py` checks `README.md` and `docs/*.md` by default.
It reports missing local targets, Markdown heading anchors (including duplicates),
and undefined explicit references. It supports inline links, images, and
reference-style links, while ignoring code examples and comments. External
URLs are skipped; root-relative links are rejected because no site root is
configured. This is a lightweight checker, not a full Markdown renderer.

## Prompt templates, skills, and instructions

A Markdown file directly under `contents/prompts/` becomes a `/filename` command after installation and `/reload`. Invoking it expands optional positional arguments and sends the result as a user request. Choose a prompt for a short, reusable, user-initiated request such as a review checklist.

The repo-only `.pi/prompts/update.md` template offers `/update pi` and `/update packages` after project trust is granted and `/reload` runs; it is not installed globally. With no argument, `/update` asks which update to perform.

Skills under `contents/skills/` use a `SKILL.md` file for specialized workflows.
Pi advertises their name, description, and path, then loads the instructions
when relevant; `/skill:name` invokes a skill explicitly. Use skills for
on-demand guidance, references, or supporting files.

Global `AGENTS.md` holds persistent working-style guidance, including readable
multiline `bash` calls and project/session-scoped temporary workspaces under
`${TMPDIR:-/tmp}/pi-agent/`. Project labels include a cwd-path hash; session
labels use available names/IDs or a unique fallback. This guides agent-created
files, not temporary output locations hardcoded by Pi or third-party tools.
`SYSTEM.md` replaces Pi's built-in system prompt.
Instruction variants are [planned](tasks/open/agent-instructions.md), not yet
selectable.

## Current settings

The initial settings enable every built-in tool available on Linux (`read`, `bash`, `edit`, `write`, `grep`, `find`, and `ls`). The optional `powershell` tool is available only to native Windows processes. The setup also uses `nvim` as the external editor, asks before trusting project configuration, disables install telemetry, and selects the built-in dark theme. Model selection is seeded from the repo only on first install and thereafter remains machine-local; credentials are always machine-local.

### Local time

`contents/extensions/harness-local-time.ts` records the machine's local time and IANA
zone once at the start of each user turn as a **hidden from chat, persistent**
custom message tagged `<harness-message extension="harness-local-time">`.
Its tracked settings live in `contents/extensions/harness-local-time/config.json`:

| `mode` | Model-facing time message |
| --- | --- |
| `"user"` (default) | Always converted by Pi to a normal user-role message, regardless of provider or model. |
| `"auto"` | For OpenAI Responses models flagged as accepting mid-conversation system messages, convert the request copy to system (Pi may emit developer or system); otherwise keep user role. This mode is experimental: an observed Codex request omitted the time, so verify the provider payload before relying on it. |

Invalid or missing config falls back to `"user"`; invalid config also prints a
warning. Reload Pi after editing the config. In either mode, later model calls
reuse the same saved time without changing the leading system prompt. Set
`PI_LOCAL_TIME_MODE=off` before launching Pi to disable the extension entirely.

The extension contributes a constant description to Pi's built-in system
rules, not to `AGENTS.md` project context. User-written `<harness-message>`
tags are escaped to `<user-spoofed-harness-message>` in the request copy;
tool and other message text is not escaped. This is not an absolute trust
boundary: for example, untrusted tool text could still contain a lookalike.

### Response statistics

`contents/extensions/message-stats.ts` adds a non-model-facing stats row after each
assistant response, including responses that contain tool calls. It shows the
local timestamp, input/output tokens, cached tokens, total response duration,
and output tk/s in a compact labeled format:

```text
2026-09-26 12:19:03 • in: 489, out: 149, cached: 217K, duration: 3.6s, tk/s: 38.7
```
It uses Pi's reported usage and streaming timing. `in` follows OMP's
accounting: uncached input plus cache-write tokens; `cached` is cache-read
tokens only. Throughput uses the decode window after the first stream delta,
or total response duration if no delta is available. Custom session entries
render the row without adding it to model context. The extension currently defers entry insertion by one
event-loop turn because Pi has no post-message-persistence hook; this is a
temporary workaround to keep the row after the assistant/tool-call entry and
should be replaced when Pi exposes that hook.

### Status footer

The two-row footer shows model/context/session information, provider quotas,
cost, cwd, and Git branch. See the [adapter guide](docs/status-footer-adapters.md)
for provider behavior, caching, and `/quota-debug` usage. **With no arguments,
`/quota-debug` opens raw responses**, which may contain sensitive data; review
and redact them before copying or sharing.

### Performance monitoring

`contents/extensions/perf-monitor.ts` records how long the hot paths in this
setup actually take, so perf claims are measured rather than argued. Spans are
started where the work happens: the footer render and its session-cost walk,
MCP row layout, quota cache writes and provider fetches, approval target
classification, and the result-review queue wait and dialog time. A sampler
also records event-loop lateness and CPU share, which shows a stall even when
no instrumented span covers it.

| Command | Output |
| --- | --- |
| `/perf` | Read-only report of every span (count, rate/s, total, p50, p95, max) plus gauges and counters, sorted by total cost. |
| `/perf slow` | Frequency filter: spans averaging at least 0.5 calls/s (not a latency filter). |
| `/perf on` / `/perf off` | Toggle recording. While off, wrapped calls still run; nothing is stored. |
| `/perf reset` | Clear the window and restart measurement. |

CPU is reported separately as percentages of one core (100% = one core), with
an interval-weighted mean; it is not summed as elapsed time. `footer.context-usage`
times Pi's context estimate separately from `footer.cost`. The report retains the
last 64 slow events with UTC end timestamps: footer renders ≥16ms and event-loop
lag ≥50ms. Matching timestamps suggest correlation, not causation. Rates are
whole-window averages; nested spans overlap and async spans include waiting.
`review.cpu-ms` and `review.cpu-percent` measure process-wide CPU over each
review dialog, including unrelated work; they do not isolate scrolling or editor
rendering. Dialog averages include time spent waiting for the user.

Percentiles use the most recent `recentSamples` durations; totals and maxima
count every sample. The store lives behind `Symbol.for`, so it stays one store
even though the loader may hand each extension file its own module instance.
Settings are read from `extensions/perf-monitor/config.json` (`enabled`,
`sampleIntervalMs`, `recentSamples`); out-of-range values fall back per key.
The instrumentation is for finding cost, not for reducing it: use the report to
decide which path is worth changing.

### Debug dumps

`contents/extensions/debugdump.ts` provides three on-demand commands:

| Command | Output |
| --- | --- |
| `/dump-context` | Copy readable text of the last captured model input: effective system prompt, available tools, and role-labelled conversation. System patches are resolved; non-text content is marked. This is a semantic view, not the exact provider wire format. |
| `/dump-session` | Copy JSON containing the last model-bound context (if available) and the complete active session branch, including replies generated after that request. |
| `/dump-request` | Copy JSON containing the last provider-specific request payload and the complete active session branch. |
| `/dump-context ./context.txt` | Save the readable view to a text file. |
| `/dump-session ./session.json` | Save the session JSON to a file. |
| `/dump-request ./request.json` | Save that JSON relative to the current working directory. |

No dump is written automatically. Explicit file paths must have an existing
parent directory; files are created with mode `0600` and **will not overwrite**
an existing file. Inspect and delete dumps when finished: they can contain
secrets, tool results, and conversation history, and the clipboard may be
retained by desktop clipboard managers. `transcript` contains raw session
entries on the active branch (including older entries omitted from model
context after compaction), not sibling branches. `currentSystemPrompt` is the
prompt at dump time; `modelBoundContext` and `providerRequest` describe only
the most recent request. We intentionally do
not install [`pi-llm-debugging`](https://pi.dev/packages/pi-llm-debugging): that
package continuously writes full requests and provider responses to the
project directory and intercepts global `fetch`.

This is **not** a clone of [OMP's `/dump`](https://github.com/can1357/oh-my-pi/blob/main/docs/session-operations-export-share-fork-resume.md):
OMP copies a readable session transcript and writes a best-effort JSON request
sidecar in the OS temp directory. Our commands copy JSON snapshots and only
write a file when given a path. To capture three stages automatically for
every request, [`pi-request-dump-extension`](https://pi.dev/packages/pi-request-dump-extension)
is an optional alternative: it records the raw user prompt, logical context,
and provider payload under `.pi/request-dumps/` by default (or
`PI_REQUEST_DUMP_DIR`). Its raw-prompt `before_agent_start` snapshot runs
before the new turn's timestamp is appended; inspect its logical-context or
provider-payload dump for that timestamp. We do not install it by default
because it persistently records sensitive data on every request.

## Permission controls

The permission package and local `interactive-review` bridge govern tool calls.
Read-like filesystem calls inside cwd are silently approved after path
resolution; mutations and other calls require approval. Results are reviewed
separately, except for `todo`, `edit`, `write`, or an exact-call **Approve without
result review** decision. Pre-execution checks still apply to these exceptions.
For results containing non-text content, review each text block first.
Then choose whether to release the non-text content.
The dialog does not display images; approve only when you trust their source.

To skip result review for specific tools, create the machine-local file
`~/.pi/agent/extensions/permission-bridge/config.json` (or under
`$PI_CODING_AGENT_DIR`):

```json
{
  "skipResultReview": {
    "tools": ["read", "grep"],
    "mcp": {
      "servers": ["limbs"],
      "tools": ["forgejo_create_issue"]
    }
  }
}
```

Names match exactly; wildcards are not supported. Run `/reload` after changes.
The installer does not manage this file. Missing or invalid configuration adds no
exclusions; invalid configuration produces a warning. **Excluded results are sent
without redaction or withholding**, including non-text content and metadata. Use
only for tools whose output you trust to reach the model. For container tools such
as `mcp` or `codemode`, excluding the container skips review of its entire
model-facing result, regardless of the nested tool. The `mcp` map separately
allows explicit server dispatches and Pi-style `mcp__limbs` or
`mcp__limbs__tool` names. Server-omitted calls, gateway discovery operations,
and `codemode` results remain reviewed. Pi-style matching is limited to
alphanumeric server names to avoid normalization ambiguity. MCP tool entries
match qualified `server_tool` names on explicit server dispatches and Pi-style
names; other tools remain reviewed. Permission checks still apply. The earlier
top-level `mcp` format is invalid and must be moved under `skipResultReview`.

See [permission policy and architecture](docs/FEATURES.md#permissions) and
[result-review requirements](docs/FEATURES.md#tool-result-review-gate) before
changing the tracked policy in
`contents/extensions/pi-permission-system/config.json`.

## Todo tool

[`@gamaraan/todos-tool`](https://github.com/gamaraan/todos-tool-pi-extension)
provides phased tasks, `/todo` commands, a terminal HUD, and session-backed
state. See [todo configuration and persistence](docs/FEATURES.md#todo-tool)
for reminder behavior and result-review handling.
