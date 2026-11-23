---
comment: this is just stream of conciousness ideas that i wrote down while the LLM was working to not interrupt it
---

###################
# pi improvements #
###################

when an approval prompt is shown and it takes up more than some specific amount of lines the terminal "flickers"
i can see that the position in the chat jumps to a higher up message very briefly
when i "zoom out", so the terminal lines get smaller, then it does not flicker once the approval prompt takes up less than some amount of space
i'm not sure what causes this issue

--------------------------------------------------------------------------------------------------------------------

the https://github.com/gotgenes/pi-packages/tree/main/packages/pi-permission-system extension claims to support https://github.com/nicobailon/pi-mcp-adapter permissions

I checked the published 38.0.0 source and configuration documentation. It parses the proxy’s tool and server arguments, then matches them against permission.mcp.

```
{
  "permission": {
    "mcp": {
      "*": "ask",
      "github_search_code": "allow",
      "github_delete_*": "deny"
    }
  }
}
```

--------------------------------------------------------------------------------------------------------------------

inspect `https://github.com/elpapi42/pi-observational-memory` as a candidate for long session memory and compaction optimization

--------------------------------------------------------------------------------------------------------------------

# improve tool call approval dialog for todo

current:
```
Tool call requires approval
Tool: todo
Rule: todo
Request: todo
input: with input {"op":"done","task":"Explain cache miss around Radius skill loading"}

  Deny
→ Allow once
  Approve without result review

↑↓ navigate  enter select  escape/ctrl+c cancel
```

wanted:
```
Tool call approval (Rule: todo)

Tool: todo

input: with input {"op":"done","task":"Explain cache miss around Radius skill loading"}

  Deny
→ Allow once
  Edit

↑↓ navigate  enter select  escape/ctrl+c cancel
```

- i don't see the benefit of the `Request` field
- there is no result review for todo because its outputs are not determined from the environment; no security neccessity

--------------------------------------------------------------------------------------------------------------------

# improve tool call approval dialog for bash

current:
```
Tool call requires approval
Tool: bash
Rule: *
Request: set -e
full command: set -e
tar -xzf /tmp/pi-mcp-footer-research.AG0a89/footer.tgz --directory /tmp/pi-mcp-footer-research.AG0a89/footer --no-same-owner --no-same-permissions
tar -xzf /tmp/pi-mcp-footer-research.AG0a89/adapter.tgz --directory /tmp/pi-mcp-footer-research.AG0a89/adapter --no-same-owner --no-same-permissions

→ Deny
  Allow once
  Approve without result review

↑↓ navigate  enter select  escape/ctrl+c cancel
```

wanted:
```
Tool call approval (Rule: *)

Tool: bash

command:
1 set -e
2 tar -xzf /tmp/pi-mcp-footer-research.AG0a89/footer.tgz --directory /tmp/pi-mcp-footer-research.AG0a89/footer --no-same-owner --no-same-permissions
3 tar -xzf /tmp/pi-mcp-footer-research.AG0a89/adapter.tgz --directory /tmp/pi-mcp-footer-research.AG0a89/adapter --no-same-owner --no-same-permissions

→ Deny
  Allow once
  Edit
  Approve without result review

↑↓ navigate  enter select  escape/ctrl+c cancel
```

- i don't see the benefit of the `Request` field
- command with slightly grayed out line numbers (because of readability of wrapping lines)

--------------------------------------------------------------------------------------------------------------------

# improve tool call approval dialog for grep

current:
```
Tool call requires approval
Tool: grep
Rule: *
Targets:
- filesystem:/var/home/djosh/.local/lib/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/interactive-mode.js
  scope: /var/home/djosh/.local/lib/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive

   Deny
 → Allow once
   Approve without result review
   Allow this target for this session
   Allow for files in this directory
   Deny this target for this session
   Deny this directory for this session

 ↑↓ navigate  enter select  escape/ctrl+c cancel
```

wanted:
```
Tool call approval (Rule: *)

Tool: grep

pattern: /detectCacheMiss|showCacheMissNotice|renderCacheMiss/
path: /var/home/djosh/.local/lib/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/interactive-mode.js
glob:
ignoreCase:
literal:
context:
limit: 8

  target: /var/home/djosh/.local/lib/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/interactive-mode.js
  parent: /var/home/djosh/.local/lib/node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive

   Deny
 → Allow once
   Edit
   Allow without result review
   Allow this target for this session
   Allow the parent for this session
   Deny this target for this session
   Deny the parent for this session

 ↑↓ navigate  enter select  escape/ctrl+c cancel
```

- list the actual tool parameters
