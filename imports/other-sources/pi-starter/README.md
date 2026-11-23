# Minimal Pi starter

This is a proposed **user-level** setup for Pi. It keeps Pi's four ordinary
tools and adds one reusable review prompt, one UI-only extension, and an
optional tool-result review gate. It does not configure a model, install
third-party packages, or replace the system prompt.

## Install selectively

Review each file before copying it to `~/.pi/agent/`. If you already have
`settings.json` or `AGENTS.md`, merge the relevant entries rather than
overwriting your existing configuration. The Pi agent directory can be changed
with `PI_CODING_AGENT_DIR`.

```
pi-starter/
  settings.json           -> ~/.pi/agent/settings.json
  AGENTS.md               -> ~/.pi/agent/AGENTS.md
  prompts/review.md       -> ~/.pi/agent/prompts/review.md
  extensions/focus.ts     -> ~/.pi/agent/extensions/focus.ts
  extensions/review-tool-results.ts
                           -> ~/.pi/agent/extensions/review-tool-results.ts
```

Run `/reload` in Pi after installing or changing these files. Use `/review` to
review working-tree changes or `/review "API compatibility"` to specify a
focus. `/focus fix parser error` shows a task reminder above the editor;
`/focus` clears it. `Ctrl+G` opens the configured external editor (`nvim`).

## Why these settings

- `read`, `bash`, `edit`, `write`: keep tool choices small. `bash` can run
  `rg`, Git, and project-specific validation. Add Pi's `grep`, `find`, and `ls`
  only if you prefer dedicated tool calls to shell commands.
- `AGENTS.md`: keeps working style short and visible. Project-specific
  instructions belong in the project's own `AGENTS.md`.
- The `/review` prompt is deliberately read-only. It asks Pi to examine both
  staged and unstaged tracked changes. Check untracked files explicitly if
  they matter to the task.
- `focus.ts` changes the UI without adding model-facing tool schemas.
- The existing Pi footer continues to show context and model details.

## Optional tool-result review gate

Copy `review-tool-results.ts` only when you want **every** model-facing tool
result paused for review. It opens the result in Pi's editor. Submit the text
unchanged to release it, edit out sensitive parts before submitting, or cancel
to give the model a withheld-result message instead. Empty submissions are
also withheld. Concurrent tool calls are reviewed one at a time.

This is deliberately a strict TUI-only gate. Non-text results (for example,
images) and runs without an interactive terminal are withheld. It clears
structured result details as well as replacing the visible text. This may
affect an extension whose state or renderer depends on `details`; test such
extensions separately. Tool execution and local output display can already
have happened before the review; this gate controls what the **next model
request** receives. Commands with network or filesystem side effects are not
made safe by reviewing their output. Keep pre-execution approval and limit
access to secrets as separate controls.

## Add code intelligence only when needed

For same-turn language-server diagnostics with few new model-facing tools,
consider `pi-lsp-lite` after inspecting its source. It supports Go, Rust,
TypeScript, Python, and C/C++ when their language servers are installed.
Install it separately with `pi install npm:pi-lsp-lite`; this starter does
not install it. If semantic navigation matters more, compare
`pi-lsp-adapter`, which adds explicit hover, definition, reference, and symbol
tools. Choose one LSP extension rather than stacking them.

For local llama.cpp models, configure `models.json` separately with the exact
endpoint, context size, and model ID that your server reports. Keep provider
credentials out of these files. Test a local model's tool use with the four
basic tools before adding more schemas.

## Verify

1. Confirm `/review` and `/focus` appear after `/reload`.
2. Run `/focus inspect tests` and clear it with `/focus`.
3. In a disposable repository, ask Pi to inspect one file, make one small
   change, and show the diff. Check that it uses only the intended tools.
4. If you enabled the gate, read a test file containing a fake token. Remove
   the token in the review editor and confirm that it does not appear in the
   model-visible tool result or the next model answer. Repeat once by
   cancelling the editor.

The review gate was exercised with a mock Pi event/UI for redaction,
cancellation, concurrent calls, non-interactive mode, and image withholding.
The extensions were checked against Pi's documented API but were not run in
Pi itself because the Pi CLI is not installed in this workspace.
