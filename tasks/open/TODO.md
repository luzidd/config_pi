# Open task index

Planning and research only. Keep the base setup small; review sources and exact
versions before selecting capabilities. These files do not authorize package
installation, configuration, implementation, or feature enablement.

## Candidate capabilities

- [ ] [Tool, context, and extension details](tool-context-extension-details.md)
- [ ] [Tool-call and individual-edit review](tool-call-editing.md)
- [ ] [Structured user-question tool](user-question-tool.md)
- [ ] [Language and code intelligence](code-intelligence.md)
- [ ] [MCP integration](mcp-integration.md)
- [ ] [MCP server status in the footer](mcp-footer-status.md)
- [ ] [Read-only plan mode](plan-mode.md)
- [ ] [Goal tracking and autonomous continuation](goal-tracking.md)
- [ ] [Persistent memory backend](persistent-memory.md)
- [ ] [MCP for all tool IO](mcp-tool-io.md)
- [ ] [Trigger-based rules and instruction injection](rules-injections.md)
- [ ] [Automatic temporary workspace extension](temp-workspace-extension.md)

## Interface and approval improvements

Derived from [developer notes](../../notes/pi-improvements.md); original notes
remain informal context, not implementation approval.

- [ ] [Tall approval dialog flicker](approval-dialog-flicker.md)
- [ ] [Current MCP permission integration review](mcp-permission-integration.md)
- [ ] [Observational memory candidate evaluation](observational-memory.md)
- [ ] [Todo approval layout and review applicability](todo-approval-layout.md)
- [ ] [Numbered multiline bash approval commands](bash-approval-layout.md)
- [ ] [Grep parameters and filesystem approval scopes](grep-approval-layout.md)

Argument editing remains owned by [tool-call editing](tool-call-editing.md);
per-tool layout tasks should reuse that workflow rather than duplicate it.

## Completed improvements

- [x] [Absolute and percentage context usage](../done/context-usage-display.md)
- [x] [Concise read result-review layout](../done/read-result-review-layout.md)
- [x] [Configurable MCP footer colors and formatting](../done/mcp-footer-presentation.md)
- [x] [One coordinated approval per tool call](../done/approval-deduplication.md)
- [x] [Meaningful MCP approval details](../done/mcp-approval-details.md)

## Configuration and maintenance

- [ ] [Selectable global instructions and system prompts](agent-instructions.md)
- [ ] [Permission and credential-use prompt guidance](permission-prompt-guidance.md)
- [ ] [Literal paths in permission classification](permission-literal-paths.md)
- [ ] [Interrupted-call permission-state cleanup investigation](permission-state-cleanup.md)
- [ ] [Optional tool activation and permission documentation](tool-activation-docs.md)
- [ ] [Prompt templates and skills](prompts-and-skills.md)
- [ ] [Documentation link checker refinements](doc-link-checker.md)

## Review order

1. Review the question tool, first-party plan-mode example, and the smallest
   useful todo/goal option.
2. Define needed LSP behavior before evaluating `pi-lens`.
3. List required MCP servers and validate the selected MCP adapter's permissions,
   configuration precedence, and native-file compatibility.
4. Compare Mnemopi reuse/migration with fresh Pi-native memory stores.
5. Record each selection in its task file; implement or install only after
   explicit approval.

No OMP/Mnemopi data migration, modification, or deletion is approved. Do not
silently enable autonomous continuation, background learning, or external
services.
