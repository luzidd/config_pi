import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionAPI, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
import debugDump from "../contents/extensions/debugdump.ts";

test("on-demand dumps include the complete active branch and keep the last request separate", async () => {
  const hooks = new Map<string, (event: { messages?: unknown[]; payload?: unknown }) => void>();
  const commands = new Map<string, (args: string, ctx: ExtensionCommandContext) => Promise<void>>();
  const notifications: Array<{ text: string; level: string }> = [];
  const copied: string[] = [];
  const branch: Array<Record<string, unknown>> = [];
  const pi = {
    on(name: string, handler: (event: { messages?: unknown[]; payload?: unknown }) => void) {
      hooks.set(name, handler);
    },
    registerCommand(name: string, options: { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }) {
      commands.set(name, options.handler);
    },
  } as unknown as ExtensionAPI;
  debugDump(pi, async (text) => { copied.push(text); });
  const cwd = await mkdtemp(join(tmpdir(), "pi-inspector-test-"));
  const ctx = {
    cwd,
    waitForIdle: async () => undefined,
    getSystemPrompt: () => "active system prompt",
    sessionManager: { getBranch: () => branch },
    ui: { notify: (text: string, level: string) => notifications.push({ text, level }) },
  } as unknown as ExtensionCommandContext;
  const contextCommand = commands.get("dump-session");
  const requestCommand = commands.get("dump-request");
  assert.ok(contextCommand);
  assert.ok(requestCommand);

  await contextCommand("", ctx);
  assert.match(notifications.pop()?.text ?? "", /No context or transcript/);

  const messages = [
    { role: "system", content: "prompt", timestamp: 0 },
    { role: "system", content: '<harness-message extension="harness-local-time">time</harness-message>', timestamp: 1 },
  ];
  hooks.get("context_with_system")?.({ messages });
  hooks.get("before_provider_request")?.({ payload: { model: "example", messages: ["sent"] } });
  messages[1]!.content = "later mutation";
  branch.push(
    { type: "message", message: { role: "user", content: "hello" } },
    { type: "custom_message", customType: "harness-local-time", content: "time", display: false },
    { type: "message", message: { role: "assistant", content: [{ type: "text", text: "final answer after request" }] } },
  );

  try {
    await contextCommand("", ctx);
    assert.equal(notifications.pop()?.level, "info");
    const contextDump = JSON.parse(copied.pop() ?? "");
    assert.equal(contextDump.modelBoundContext[1].content, '<harness-message extension="harness-local-time">time</harness-message>');
    assert.equal(contextDump.currentSystemPrompt, "active system prompt");
    assert.equal(contextDump.transcript.at(-1).message.content[0].text, "final answer after request");

    await commands.get("dump-context")!("", ctx);
    const readable = copied.pop() ?? "";
    assert.match(readable, /=== EFFECTIVE SYSTEM PROMPT ===/);
    assert.match(readable, /harness-local-time/);
    assert.doesNotMatch(readable, /final answer after request|later mutation/);

    await requestCommand("", ctx);
    assert.equal(notifications.pop()?.level, "info");
    const requestDump = JSON.parse(copied.pop() ?? "");
    assert.deepEqual(requestDump.providerRequest, { model: "example", messages: ["sent"] });
    assert.equal(requestDump.currentSystemPrompt, "active system prompt");
    assert.equal(requestDump.transcript.at(-1).message.role, "assistant");

    await requestCommand("requested.json", ctx);
    assert.equal(notifications.pop()?.level, "info");
    const requestedPath = join(cwd, "requested.json");
    assert.equal((await stat(requestedPath)).mode & 0o777, 0o600);
    assert.equal(JSON.parse(await readFile(requestedPath, "utf8")).transcript.length, 3);
    await requestCommand("requested.json", ctx);
    assert.equal(notifications.pop()?.level, "error");
    hooks.get("session_start")?.({});
    await requestCommand("", ctx);
    assert.match(notifications.pop()?.text ?? "", /No provider request captured/);
    await contextCommand("", ctx);
    assert.equal(JSON.parse(copied.pop() ?? "").transcript.length, 3);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
