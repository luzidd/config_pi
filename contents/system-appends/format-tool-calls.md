## Format Tool Calls

- Format scripts in tool calls for readability to not be one huge line!
- Put distinct steps on separate lines.
- Split long pipelines across lines using `\`.
- Add comments when the purpose of a non-obvious command needs explanation.
- Avoid comments that merely restate the command.

### Example

Avoid:

```bash
curl -fsSL https://example.com/reference.mdx | rg -ni -C 2 'text.*(string1|string2)' | head -80
```

Prefer:

```bash
curl -fsSL https://example.com/reference.mdx | \
    rg -ni -C 2 'text.*(string1|string2)' | \
    head -80
```

