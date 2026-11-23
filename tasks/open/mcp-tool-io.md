# Research: MCP for all tool IO

Can MCP replace all agent tools, including `read`, `write`, `edit`, and `bash`?
This is broader than [connecting selected MCP servers](mcp-integration.md).

## Potential benefits

- Harness-independent tools, making agent harnesses easier to switch.
- One implementation of tool behavior rather than one per harness.
- Remote or isolated workspaces: a local agent with tool servers on another
  host or in a container.

## Questions

- [ ] Assess whether all required tools can be exposed through MCP.
- [ ] Explore a tool-server web UI for permission requests and approval, where
  the user can inspect and edit call arguments and results.

Research only; see the [task index](TODO.md) for approval constraints.
