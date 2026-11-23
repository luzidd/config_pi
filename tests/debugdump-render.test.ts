import assert from "node:assert/strict";
import test from "node:test";
import { renderContext } from "../contents/extensions/debugdump/render.ts";

test("readable context resolves changed and removed sections and preserves conversation order", () => {
  const messages = [
    { role: "system", content: "Base rules", sections: { adhd: "OLD RULE", work: "WORK RULE" }, toolsAdded: [{ name: "read", description: "Read files", parameters: { type: "object" } }] },
    { role: "user", content: [{ type: "text", text: "My question" }, { type: "image", mimeType: "image/png", data: "PRIVATE_BASE64" }] },
    { role: "system", content: "", sections: { adhd: null, work: "NEW WORK RULE" } },
    { role: "assistant", content: [{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "file.txt" } }] },
    { role: "toolResult", toolName: "read", toolCallId: "call-1", content: [{ type: "text", text: "File contents" }] },
  ];
  const before = JSON.stringify(messages);
  const output = renderContext(messages);
  assert.match(output, /Base rules/);
  assert.match(output, /NEW WORK RULE/);
  assert.doesNotMatch(output, /OLD RULE|>WORK RULE|PRIVATE_BASE64/);
  assert.match(output, /AVAILABLE TOOLS[\s\S]*Read files/);
  assert.match(output, /My question[\s\S]*Image: image\/png[\s\S]*Tool call: read[\s\S]*file.txt[\s\S]*File contents/);
  assert.equal(JSON.stringify(messages), before);
});
