# Feature requirements

Requirements and selected implementations for the Pi setup. Unselected capabilities are planned, not necessarily installed.

## Configuration principles

- Keep Pi's core minimal and add each capability deliberately.
- Keep this repository as the source of truth for configuration and locally maintained extensions.
- Review third-party extension source before adoption and pin accepted versions.
- Keep credentials, authentication state, session data, and other machine-local state out of the repository.

## Permissions

Pi must provide an approval layer for tool calls.

### Policy configuration

- Default permissions must be configurable per tool.
- A tool policy must be able to require interactive approval or allow execution without approval.
- File tools must support path-sensitive policies rather than one global decision for every path.
- Initial preferred policy:
  - `read`: allow without approval for files inside the current working directory.
  - `edit`: require approval.
  - `write`: require approval.
- Policies for every other installed tool must also be configurable.

### Approval interaction

- When approval is required, the user must be able to approve or deny the tool call before execution.
- When `read` targets a path outside the current working directory, its approval dialog must include an **Allow for files in this directory** action.
- A directory allowance must persist for the rest of the current session.
- A remembered allowance must be scoped to the relevant tool and directory; it must not silently grant unrelated tools or broader paths.
- Session allowances must not become permanent configuration.

### Network fetch permissions

- HTTP(S) fetching may remain a dedicated web-access tool; reproducing OMP's overloaded `read` tool is not required.
- Web search and fetch calls must use the same centralized permission system as `read`, `write`, `edit`, and other tools rather than maintaining an independent approval mechanism.
- A fetch approval dialog must offer:
  - **Allow once**;
  - **Allow this target for this session** (for example, `https://registry.npmjs.org/pi-hermes-memory/latest`);
  - **Allow this scope for this session** (the URL origin, for example, `origin:https://registry.npmjs.org`);
  - **Deny**;
  - **Deny this target for this session**;
  - **Deny this scope for this session**.
- Target and origin decisions must be session-only and scoped to network reads; they must not silently authorize file writes, shell commands, or unrelated capability classes.
- URL matching must normalize the scheme, host, and effective port. Fragments are not sent over HTTP and must not affect the permission identity; paths and query strings remain part of an exact target identity.
- Redirects must be checked before following them. A target or origin grant must not authorize a redirect to a different origin.

### Safety requirements

- Permission checks must use normalized, resolved paths so `..`, `~`, relative paths, and symlinks cannot bypass directory policies.
- Calls containing multiple paths must be approved according to every affected path.
- Failure in the permission layer must block execution rather than silently allow it.

### Existing extension assessment

Before implementing a permission extension locally, check whether an existing maintained Pi extension satisfies the policy and session-scoped directory requirements. Any candidate must be source-reviewed before adoption.

### Selected architecture

- Use [`@gotgenes/pi-permission-system@42.2.0`](https://github.com/gotgenes/pi-packages/tree/main/packages/pi-permission-system) for deterministic policy composition, canonical path checks, bash parsing, MCP/skill gates, project-trust handling, and audit logging.
- Use the local `contents/extensions/permission-bridge.ts` authorizer for the required interaction semantics. Its target classification and session-rule model are adapted from `@oh-my-pi/read-target-guard`.
- Keep one policy path: the upstream engine decides `allow`/`ask`/`deny`; the bridge handles interactive `ask` decisions, target/scope session rules, and exact-call result-review bypass.
- The tracked policy sets `read` to `allow` and the upstream `external_directory` gate to `ask`, so outside-directory access reaches a separate boundary check. The bridge supports session-scoped target and directory approvals; Pi infrastructure reads can be exempted by the upstream engine.
- The tracked policy asks for `.env` and `.secret` variants; private keys, key containers, and conventional credentials files remain denied. The listed limbs MCP tools are allowed at this layer and rely on limbs' own permissions; other MCP tools ask.
- Session grants and denials cover filesystem targets/directories and HTTP(S) targets/origins. They are held in memory and cleared on shutdown or reload. Audit logs live under `~/.pi/agent/extensions/pi-permission-system/logs/`.
- If the configured bridge is unavailable, the upstream engine falls back to its own terminal authorizer rather than silently allowing the request.
- A future fetch implementation must expose redirects to this permission boundary before following them; approving an initial URL alone is not sufficient.

## Tool-result review gate

Pi must provide a strict review boundary between tool execution and the next model request.

- By default, tool results intended for model context pause for user review. Exempt `todo` results, which summarize local task state and need intact `details.phases` for session replay after compaction. Also exempt `edit` and `write` results after pre-execution authorization; mutation results can contain file content, so keep permission and path checks.
- When a tool call already requires pre-execution approval, that dialog must also offer an **Approve without result review** action.
- Choosing that action must bypass post-execution review only for the approved tool call and deliver its normal result directly to the model.
- The bypass must be keyed to the exact tool-call identity so concurrent or later calls cannot inherit it accidentally.
- Ordinary approval must still execute the tool; non-exempt results go through the review gate.
- In interactive terminal mode, open the textual result in an editor labeled with the originating tool name.
- The user must be able to:
  - submit the result unchanged;
  - edit or redact it before release to the model;
  - cancel review to withhold the result.
- An empty submission must be treated as withheld, not as approval to send an empty raw result.
- A withheld result must be replaced with an explicit model-visible marker and marked as an error so the agent does not assume the tool succeeded normally.
- When a result is edited or withheld, clear structured result details as well as visible text so raw paths, output, or secrets cannot leak through metadata.
- Releasing a result unchanged is not an edit: keep its details and structured output, so tools that declare an `outputSchema` keep machine-readable results the user accepted as written.
- Review only results that reach the model. A nested call made by another tool (codemode script, MCP proxy dispatch) returns its result to the caller, so the container's result is the reviewed one; choosing "Approve without result review" for the nested call must cover the container id too, or the choice would affect nothing the model ever sees.
- Non-text results must require explicit approval; the dialog warns that non-text content is not displayed.
- Mixed results must present each non-empty text block for review before the non-text approval.
- Cancelling either step must withhold the entire result.
- For reviewed tools, runs without a supported interactive review UI must fail closed and withhold results.
- Concurrent tool results must be queued and reviewed one at a time so dialogs do not overlap.
- Review-handler failures must fail closed and never release the original result.
- The gate controls what the model receives after execution. It does not undo tool side effects or replace pre-execution permission checks.

## Todo tool

- Provide a model-callable todo tool suitable for multi-step work.
- Show current task state in the terminal UI.
- Preserve task state across ordinary turns, compaction, and Pi reloads when practical.
- Support at least pending, in-progress, completed, and abandoned states.

Selected: `@gamaraan/todos-tool@0.3.0`, configured by `contents/todo.json`.
The default `eager: "default"` avoids a first-turn todo prelude. At
`agent_settled`, unfinished, unblocked tasks can trigger up to three hidden
reminders with fresh turns. Pi converts them to **user-role** messages, not
developer messages; `<system-reminder>` tags are literal text. The bundled
skill description contributes static system-prompt guidance independently.

Todo calls require permission, but their results retain `details.phases` for
session replay after compaction or reload. See the
[result-review exceptions](#tool-result-review-gate).

## User question tool

- Provide a model-callable tool for asking structured questions instead of guessing.
- Support multiple concise options with descriptions.
- Support a recommended/default option.
- Support free-form input when the listed choices are insufficient.
- Prefer a native terminal dialog over encoding the interaction as ordinary assistant prose.

## Code intelligence

- Integrate `pi-lens` for LSP-backed code intelligence, diagnostics, and related development feedback.
- Review which `pi-lens` features and model-facing tools are enabled so unnecessary functionality can remain disabled.

## Web access

- Provide model-callable web search.
- Prefer a focused search/fetch surface over enabling many overlapping providers or crawlers.
- Provider credentials and provider-specific configuration must remain machine-local.
- Network tool calls must participate in the permission policy.

### Selected: Radius MCP for search

- Use `https://radius.pi.dev/mcp` through `pi-mcp-adapter`; see the
  [migration and authentication workflow](../README.md#radius-mcp).
- Remove the entire deprecated `@earendil-works/pi-radius` package, not just
  its search extension. It is no longer declared in the template.
- Keep the server definition and credentials machine-local. Use the adapter's
  MCP sign-in flow when needed; the current server does not bind authentication
  to the Radius model-provider login.
- Search is `radius_tools_webSearch_run`, with `body.query`, optional
  `body.objective`, and `body.max_results`. Explicit page fetching is a separate
  `radius_tools_webFetch_run` operation. Inspect current schemas before calling.
- The catalog also includes organization administration tools. Keep the MCP
  permission policy enabled; adapter-side `approveTools` is disabled so the
  bridge dialog is the single MCP consent step. Discovering a tool is
  not authorization to run it. Searches may charge organization credits.
- Sequential health and authenticated-context smoke checks passed after the
  provider-auth binding was removed, and subsequent MCP web searches succeeded.
  The earlier stall's cause and broader permission boundaries remain unverified.
- The old extension's snippet-only review is historical, not a guarantee about
  every MCP tool. The `pi-web-access` rejection below remains as a historical
  record; its implicit-fetch concerns still apply when evaluating alternatives.

### Rejected candidate: `pi-web-access@0.31.0` (fetch remains gated)

- Its `tools` configuration can disable `fetchContent` and `sourceCheck`, but the search tool also accepts `includeContent: true` and fetches result pages in the background; the permission bridge would have to reject that option before execution. Disabling `fetchContent` alone is insufficient.
- Its direct fetch code follows redirects after SSRF validation but does not ask the permission bridge to approve each new URL; the current `onRedirect` hook is synchronous. SSRF safety is not a substitute for target/origin consent.

## MCP

- Select `pi-mcp-adapter@7.0.1` and explicitly disable native MCP with
  `-builtin:mcp`. Its public status feed and lifecycle controls justify the
  additional integration; the former native-first decision is superseded.
- Allow user-level and trusted project-level server configuration without
  committing credentials. Adapter 7.0.1 translates existing Pi-format files
  on Pi ≥0.99; do not automatically move or duplicate server definitions.
- Merge `contents/mcp.json` and `contents/mcp-adapter.json` with missing defaults
  and definitions only. Preserve local values, complete server definitions,
  and authentication using the settings installer's safety safeguards.
- Keep proxy permissions at `ask` and disable adapter-side tool approval so one
  human decision covers one MCP operation. Disable URL
  installation, scripting, Jev semantic search, and sampling by default; do not
  auto-import host configurations or silently enable new project servers.
- Pi-visible proxy/direct results participate in the result-review bridge. Only
  the model-facing result is reviewed: a nested call's result returns to the
  calling tool, so the container's result is reviewed instead. Internal
  UI-originated calls are not individual Pi tool events; explicitly test these
  boundaries before claiming full coverage.
- Server startup and credential commands are not sandboxed by tool-call approval.
- Do not enable arbitrary project MCP servers before trust and approval.

See [MCP setup and ownership](../README.md#mcp-servers).

## Plan mode

- Provide a read-only planning mode.
- Planning must prevent file mutation and other disallowed side effects rather than relying only on prompt instructions.
- The user must be able to enter and leave plan mode explicitly.
- Plans should be reviewable before implementation begins.

## Goal tracking

- Provide a persistent goal for longer-running work.
- Surface goal progress in the terminal UI.
- Prevent the agent from declaring completion while required goal criteria remain unresolved.
- Goal state should survive ordinary turns and compaction.

## Status line

- Use the supported `ctx.ui.setFooter()` API, preserving the existing two-row layout and adding a passive MCP third row rather than installing a third-party replacement footer.
- Row one: active model and thinking level | context usage/window | session name.
- Row two: provider and cumulative cost | provider/account quota stats | cwd and Git branch.
- Row three: MCP connected/enabled ratio, connected server names with tool counts,
  then subdued unavailable names. Prioritize connected entries when narrow;
  omit scope prefixes until the adapter publishes reliable provenance.
- Keep provider-specific fetching and parsing in local, source-controlled adapters, separate from layout. Support OpenCode Go, OpenAI Codex, and z.AI.
- Cache normalized snapshots with a bounded TTL; retain the last good snapshot on transient failures. Show unavailable or unauthorized states rather than guessed quota. Refresh failures must not interrupt the assistant.
- See the [adapter contract and provider behavior](status-footer-adapters.md) for endpoints, fallback windows, caching, and diagnostics.
- Keep `message-stats.ts` as the per-response transcript telemetry row and the todos tool's HUD/widget for task state.

## Per-message throughput

- Show a UI-only stats row after each assistant response, including tool-call responses, using Pi's reported usage and timing. Include timestamp, input/output/cache tokens, duration, and output tk/s.
- Persist rows as custom session entries, without adding model-facing tools or changing requests.
- See [response statistics](../README.md#response-statistics) for accounting, throughput measurement, and the temporary transcript-order workaround.

## Memory

- Add persistent memory only after comparing available approaches.
- Compare candidates with Mnemopi, which is the known reference from the current OMP setup.
- The comparison must cover:
  - local versus hosted storage;
  - automatic extraction and consolidation;
  - explicit remember/recall tools;
  - semantic and full-text search;
  - project/session/user scoping;
  - secret handling and redaction;
  - context-injection policy and token cost;
  - portability, inspectability, and backup format;
  - deletion, correction, and opt-out controls.
- Memory must not send repository content or personal data to an additional external service without explicit configuration.

## Verification expectations

For every selected capability:

1. Record the source, pinned version or commit, and enabled resources.
2. Verify the extension loads under the pinned Pi version.
3. Exercise its primary behavior in a temporary agent directory before installation.
4. Document configuration, commands, data storage, and removal steps.
5. Confirm that adding it does not silently enable unrelated tools or network access.
