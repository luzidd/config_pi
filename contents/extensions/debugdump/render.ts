import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai";

/** A semantic inspection view, not a provider-specific serialized request. */
export function renderContext(messages: Array<{ role: string; [key: string]: unknown }>): string {
  const parts = [
    "LAST CAPTURED MODEL INPUT",
    "Readable view: system updates are resolved below, not shown in their original positions.\nNon-text content is marked; this is not the exact provider wire format.\nChanges after the last request and the resulting assistant reply are not included.",
    "=== EFFECTIVE SYSTEM PROMPT ===\n" + getCurrentSystemPrompt(messages),
  ];
  const tools = getCurrentTools(messages);
  if (tools.length) {
    parts.push("=== AVAILABLE TOOLS ===\n" + tools.map((tool) =>
      `${tool.name}\n${tool.description}\nParameters:\n${JSON.stringify(tool.parameters, null, 2)}`,
    ).join("\n\n"));
  }
  for (const message of messages) {
    if (message.role === "system") continue;
    const metadata = [message.toolName, message.toolCallId, message.customType].filter((value) => typeof value === "string").join(" · ");
    parts.push(`=== ${message.role.toUpperCase()}${metadata ? ` (${metadata})` : ""} ===\n${renderContent(message.content)}`);
  }
  return parts.join("\n\n");
}

function renderContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content === undefined ? "[No content]" : JSON.stringify(content, null, 2);
  return content.map((block: unknown) => {
    if (!block || typeof block !== "object") return JSON.stringify(block);
    const item = block as Record<string, unknown>;
    if (item.type === "text" && typeof item.text === "string") return item.text;
    if (item.type === "thinking" && typeof item.thinking === "string") return `[Thinking]\n${item.thinking}`;
    if (item.type === "toolCall") return `[Tool call: ${String(item.name)} · ${String(item.id)}]\n${JSON.stringify(item.arguments, null, 2)}`;
    if (item.type === "image") return `[Image: ${String(item.mimeType ?? "unknown format")} — binary data omitted]`;
    return `[Non-text block: ${String(item.type ?? "unknown")} — not expanded]`;
  }).join("\n\n");
}
