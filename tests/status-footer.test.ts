import assert from "node:assert/strict";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { formatContextUsage, formatQuota, formatQuotaDebugReport, formatRawQuotaResponses, layoutStatusRow, default as statusFooter, type ProviderQuotaSnapshot, type QuotaSource } from "../contents/extensions/status-footer.ts";

test("context usage displays Pi's token estimate independently of rounded percentage", () => {
  assert.equal(formatContextUsage({ tokens: 12700, contextWindow: 272000, percent: 4.7 }), "12.7K / 272K (4.7%)");
  assert.equal(formatContextUsage({ tokens: 0, contextWindow: 272000, percent: 0 }), "0 / 272K (0.0%)");
  assert.equal(formatContextUsage({ tokens: null, contextWindow: 272000, percent: null }), "? / 272K (?%)");
  assert.equal(formatContextUsage(undefined), "? / ? (?%)");
  assert.equal(formatContextUsage({ tokens: 271728, contextWindow: 272000, percent: 99.9 }), "271.7K / 272K (99.9%)");
  assert.equal(formatContextUsage({ tokens: 272000, contextWindow: 272000, percent: 100 }), "272.0K / 272K (100.0%)");
  assert.equal(formatContextUsage({ tokens: 299200, contextWindow: 272000, percent: 110 }), "299.2K / 272K (110.0%)");
  assert.equal(formatContextUsage({ tokens: 1500000, contextWindow: 2000000, percent: 75 }), "1.5M / 2.0M (75.0%)");
  for (const value of [NaN, Infinity, -1]) {
    assert.equal(formatContextUsage({ tokens: value, contextWindow: value, percent: value }), "? / ? (?%)");
  }
});

test("footer renders absolute context occupancy and responds to compaction and model changes", async () => {
  let start: ((event: never, ctx: ExtensionContext) => unknown) | undefined;
  let footer: { render(width: number): readonly string[] } | undefined;
  let usage: ReturnType<ExtensionContext["getContextUsage"]> = { tokens: 12700, contextWindow: 272000, percent: 4.7 };
  const pi = {
    on: (name: string, handler: typeof start) => { if (name === "session_start") start = handler; },
    registerCommand: () => undefined,
    events: { on: () => () => undefined },
  } as unknown as ExtensionAPI;
  statusFooter(pi, { snapshot: () => undefined });
  const context = {
    mode: "tui", cwd: "/fixture", model: { id: "model", provider: "fixture" },
    getContextUsage: () => usage,
    sessionManager: { getSessionName: () => "session", getEntries: () => [] },
    ui: { setFooter: (factory: Parameters<ExtensionContext["ui"]["setFooter"]>[0]) => {
      footer = factory?.({ requestRender: () => undefined } as never,
        { fg: (_color: string, text: string) => text } as never,
        { getGitBranch: () => undefined, onBranchChange: () => () => undefined } as never);
    } },
  } as unknown as ExtensionContext;
  assert.ok(start);
  await start({} as never, context);
  assert.match(footer?.render(120)[0] ?? "", /12\.7K \/ 272K \(4\.7%\)/);
  usage = { tokens: null, contextWindow: 272000, percent: null };
  assert.match(footer?.render(120)[0] ?? "", /\? \/ 272K \(\?%\)/);
  context.model = { ...context.model!, id: "replacement-model" };
  usage = { tokens: 500, contextWindow: 1000000, percent: 0.05 };
  assert.match(footer?.render(120)[0] ?? "", /replacement-model.*500 \/ 1\.0M \(0\.1%\)/);
  usage = { tokens: 999000, contextWindow: 1000000, percent: 99.9 };
  assert.match(footer?.render(120)[0] ?? "", /999\.0K \/ 1\.0M \(99\.9%\)/);
  for (const width of [30, 40, 80, 120]) {
    for (const row of footer?.render(width) ?? []) assert.ok(visibleWidth(row) <= width);
  }
});

test("footer caches history until persisted leaf, model, or session changes", async () => {
  let start: ((event: never, ctx: ExtensionContext) => unknown) | undefined;
  let footer: { render(width: number): readonly string[] } | undefined;
  let leaf: string | null = null;
  let estimates = 0;
  let scans = 0;
  let tokens: number | null = 1000;
  let cost = 1;
  const pi = {
    on: (name: string, handler: typeof start) => { if (name === "session_start") start = handler; },
    registerCommand: () => undefined,
    events: { on: () => () => undefined },
  } as unknown as ExtensionAPI;
  statusFooter(pi, { snapshot: () => undefined });
  const context = {
    mode: "tui", cwd: "/fixture", model: { id: "model", provider: "fixture", contextWindow: 100000 },
    getContextUsage: () => {
      estimates++;
      return { tokens, contextWindow: 100000, percent: tokens === null ? null : tokens / 1000 };
    },
    sessionManager: {
      getLeafId: () => leaf, getSessionName: () => "session",
      getEntries: () => { scans++; return [{ type: "message", message: { usage: { cost: { total: cost } } } }]; },
    },
    ui: { setFooter: (factory: Parameters<ExtensionContext["ui"]["setFooter"]>[0]) => {
      footer = factory?.({ requestRender: () => undefined } as never,
        { fg: (_color: string, text: string) => text } as never,
        { getGitBranch: () => undefined, onBranchChange: () => () => undefined } as never);
    } },
  } as unknown as ExtensionContext;
  await start!({} as never, context);
  footer!.render(120);
  for (let i = 0; i < 10; i++) footer!.render(80 + i);
  assert.deepEqual([estimates, scans], [1, 1], "repaints and resizes reuse values, including an empty leaf");

  // Persistence happens after callbacks: the next render must observe it.
  leaf = "assistant"; tokens = 2000; cost = 2;
  assert.match(footer!.render(120).join("\n"), /2\.0K.*|\$2\.000/);
  assert.deepEqual([estimates, scans], [2, 2]);
  assert.match(footer!.render(120)[1], /\$2\.000/);

  leaf = "compaction"; tokens = null;
  assert.match(footer!.render(120)[0], /\? \/ 100K \(\?%\)/);
  leaf = "earlier-branch"; tokens = 500;
  assert.match(footer!.render(120)[0], /500 \/ 100K/);
  assert.deepEqual([estimates, scans], [4, 4]);

  context.model = { ...context.model!, id: "other-model" };
  footer!.render(120);
  context.model.contextWindow = 200000;
  footer!.render(120);
  assert.deepEqual([estimates, scans], [6, 6], "model identity and capacity changes invalidate");

  await start!({} as never, context);
  footer!.render(120);
  assert.deepEqual([estimates, scans], [7, 7], "session start or reload creates a fresh cache");
});

test("formats normalized provider quota windows", () => {
  const snapshot: ProviderQuotaSnapshot = {
    providerId: "opencode-go",
    state: "fresh",
    windows: [
      { label: "5h", usedPercent: 45, resetAt: Date.now() + 38 * 60_000 },
      { label: "7d", usedPercent: 18 },
      { label: "mo", usedPercent: 9 },
    ],
  };
  assert.match(formatQuota(snapshot), /^5h 45% \(3[78]m\) · 7d 18% · mo 9%$/);
});

test("renders an explicit unavailable state before adapters exist", () => {
  assert.equal(formatQuota(undefined), "quota unavailable");
  assert.equal(formatQuota({ providerId: "zai", state: "unauthorized", windows: [] }), "quota unavailable");
  assert.equal(formatQuota({ providerId: "zai", state: "unauthorized", windows: [], reason: "HTTP 401" }), "quota unavailable (HTTP 401)");
  assert.equal(formatQuota({ providerId: "opencode-go", state: "unavailable", windows: [], reason: "quota HTTP 429" }), "quota unavailable (quota HTTP 429)");
});

test("quota debug command validates provider and shows sanitized diagnostics on demand", async () => {
  const handlers = new Map<string, (args: string, ctx: ExtensionCommandContext) => Promise<void>>();
  const pi = {
    on: () => () => undefined,
    registerCommand: (name: string, options: { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> }) => {
      handlers.set(name, options.handler);
    },
    events: { on: () => () => undefined },
  } as unknown as ExtensionAPI;
  const requested: string[] = [];
  const source: QuotaSource = {
    snapshot: () => undefined,
    diagnose: async (_ctx, providerId, capture) => {
      assert.equal(capture, undefined);
      requested.push(providerId);
      return [{ providerId: "zai", state: "unavailable", windows: [], reason: "no recognized quota windows", diagnostic: "success=true\ndata=object; data.limits=array (1 entries)" }];
    },
  };
  statusFooter(pi, source);
  const messages: Array<{ text: string; type?: string }> = [];
  const context = {
    waitForIdle: async () => undefined,
    ui: { notify: (text: string, type?: string) => messages.push({ text, type }) },
  } as unknown as ExtensionCommandContext;
  const handler = handlers.get("quota-debug");
  assert.ok(handler);
  assert.deepEqual(requested, []);
  await handler("", context);
  await handler("not-a-provider", context);
  assert.deepEqual(requested, []);
  assert.equal(messages[0]?.type, "warning");
  await handler("zai", context);
  assert.deepEqual(requested, ["zai"]);
  assert.match(messages.at(-1)?.text ?? "", /zai: unavailable \(no recognized quota windows\)\nsuccess=true/);
  await handler("all", context);
  assert.deepEqual(requested, ["zai", "all"]);
  assert.equal(formatQuotaDebugReport([{ providerId: "zai", state: "error", windows: [], reason: "HTTP 429" }]), "zai: error (HTTP 429)\nNo response structure available.");
});

test("raw quota command reviews complete response locally before an explicit clipboard choice", async () => {
  let handler: ((args: string, ctx: ExtensionCommandContext) => Promise<void>) | undefined;
  const pi = {
    on: () => () => undefined,
    registerCommand: (name: string, options: { handler: typeof handler }) => {
      if (name === "quota-debug") handler = options.handler;
    },
    events: { on: () => () => undefined },
  } as unknown as ExtensionAPI;
  let refreshCount = 0;
  const source: QuotaSource = {
    snapshot: () => undefined,
    diagnose: async (_ctx, providerId, capture) => {
      assert.equal(providerId, "zai");
      refreshCount += 1;
      capture?.({ providerId, status: 200, body: '{"type":"OTHER_LIMIT","private":"fixture-private"}' });
      return [{ providerId, state: "unavailable", windows: [], reason: "no recognized quota windows" }];
    },
  };
  const copied: string[] = [];
  statusFooter(pi, source, async (text) => { copied.push(text); });
  assert.ok(handler);
  const notifications: string[] = [];
  let editorText = "";
  const ctx = {
    mode: "tui",
    waitForIdle: async () => undefined,
    ui: {
      notify: (message: string) => notifications.push(message),
      editor: async (title: string, prefill: string) => {
        assert.match(title, /may contain private data/);
        editorText = prefill;
        return prefill.replace("fixture-private", "[redacted]");
      },
      select: async (_title: string, options: string[]) => {
        assert.equal(options[0], "Discard");
        return "Copy reviewed text";
      },
    },
  } as unknown as ExtensionCommandContext;
  await handler("zai --raw extra", ctx);
  assert.equal(refreshCount, 0);
  await handler("zai --raw", { ...ctx, mode: "rpc" } as ExtensionCommandContext);
  assert.equal(refreshCount, 0);
  await handler("zai --raw", ctx);
  assert.equal(refreshCount, 1);
  assert.match(editorText, /OTHER_LIMIT/);
  assert.match(editorText, /fixture-private/);
  assert.match(copied[0] ?? "", /\[redacted\]/);
  assert.doesNotMatch(copied[0] ?? "", /fixture-private/);
  assert.doesNotMatch(notifications.join(" "), /fixture-private|OTHER_LIMIT/);
});

test("bare quota-debug is equivalent to all --raw in the local editor", async () => {
  let handler: ((args: string, ctx: ExtensionCommandContext) => Promise<void>) | undefined;
  const pi = {
    on: () => () => undefined,
    registerCommand: (_name: string, options: { handler: typeof handler }) => { handler = options.handler; },
    events: { on: () => () => undefined },
  } as unknown as ExtensionAPI;
  const requested: string[] = [];
  const source: QuotaSource = {
    snapshot: () => undefined,
    diagnose: async (_ctx, providerId, capture) => {
      requested.push(providerId);
      capture?.({ providerId: "opencode-go", status: 401, body: "go-fixture" });
      capture?.({ providerId: "openai-codex", status: 403, body: "codex-fixture" });
      capture?.({ providerId: "zai", status: 200, body: "zai-fixture" });
      return [];
    },
  };
  statusFooter(pi, source);
  const reviews: string[] = [];
  const context = {
    mode: "tui",
    waitForIdle: async () => undefined,
    ui: {
      notify: () => undefined,
      editor: async (_title: string, prefill: string) => { reviews.push(prefill); return undefined; },
    },
  } as unknown as ExtensionCommandContext;
  assert.ok(handler);
  await handler("", context);
  await handler("all --raw", context);
  assert.deepEqual(requested, ["all", "all"]);
  assert.equal(reviews.length, 2);
  assert.equal(reviews[0], reviews[1]);
  assert.match(reviews[0] ?? "", /opencode-go HTTP 401\ngo-fixture/);
  assert.match(reviews[0] ?? "", /openai-codex HTTP 403\ncodex-fixture/);
  assert.match(reviews[0] ?? "", /zai HTTP 200\nzai-fixture/);
});

test("raw quota response can be discarded without clipboard or model delivery", async () => {
  let handler: ((args: string, ctx: ExtensionCommandContext) => Promise<void>) | undefined;
  const pi = {
    on: () => () => undefined,
    registerCommand: (_name: string, options: { handler: typeof handler }) => { handler = options.handler; },
    events: { on: () => () => undefined },
  } as unknown as ExtensionAPI;
  const source: QuotaSource = {
    snapshot: () => undefined,
    diagnose: async (_ctx, providerId, capture) => {
      capture?.({ providerId, status: 403, body: "fixture-error" });
      return [{ providerId, state: "unauthorized", windows: [], reason: "quota credentials rejected" }];
    },
  };
  const copied: string[] = [];
  statusFooter(pi, source, async (text) => { copied.push(text); });
  assert.ok(handler);
  const context = {
    mode: "tui",
    waitForIdle: async () => undefined,
    ui: {
      notify: () => undefined,
      editor: async () => "redacted",
      select: async () => "Discard",
    },
  } as unknown as ExtensionCommandContext;
  await handler("openai-codex --raw", context);
  assert.deepEqual(copied, []);
  assert.match(formatRawQuotaResponses([{ providerId: "zai", status: 401, body: "bad \u001b[31m" }]), /bad \\u001b\[31m/);
  assert.doesNotMatch(formatRawQuotaResponses([{ providerId: "zai", status: 401, body: "bad \u001b[31m" }]), /\u001b/);
  const body = '{"number":9007199254740993,"number":2}';
  assert.equal(formatRawQuotaResponses([{ providerId: "zai", status: 200, body }]), `zai HTTP 200\n${body}`);
});

test("message end refreshes only the speaking provider and throttles immediate repeats", async () => {
  const handlers = new Map<string, (event: never, ctx: never) => unknown>();
  const pi = {
    on: (name: string, handler: (event: never, ctx: never) => unknown) => { handlers.set(name, handler); return () => undefined; },
    registerCommand: () => undefined,
    events: { on: () => () => undefined },
  } as unknown as ExtensionAPI;
  const refreshed: Array<string | undefined> = [];
  const source: QuotaSource = {
    snapshot: () => undefined,
    observeCost: () => undefined,
    refresh: async (_ctx, providerId) => { refreshed.push(providerId); },
  };
  statusFooter(pi, source);
  const messageEnd = handlers.get("message_end");
  assert.ok(messageEnd);
  const sessionStart = handlers.get("session_start");
  assert.ok(sessionStart);
  const context = {
    mode: "tui",
    ui: { setFooter: () => undefined },
  } as unknown as ExtensionContext;
  const event = { message: { role: "assistant", provider: "zai", usage: { cost: { total: 0.5 } } } };
  await sessionStart({} as never, context as never);
  await messageEnd(event as never, context as never);
  await messageEnd(event as never, context as never);
  assert.deepEqual(refreshed, [undefined, "zai"]);
});

test("lays out status columns within terminal width", () => {
  const row = layoutStatusRow(["qwen3.8-flash • high", "13.2%/1.0M", "pi-customization"], 72, [0.38, 0.27, 0.35]);
  assert.ok(row.includes(" │ "));
  assert.ok(visibleWidth(row) <= 72);
});

test("truncates long status columns rather than overflowing", () => {
  const row = layoutStatusRow(["a very long model name", "$0.662", "~/Projects/pi-agent-setup (main)"], 40, [0.38, 0.27, 0.35]);
  assert.ok(visibleWidth(row) <= 40);
});
