import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import perfMonitor, {
  DEFAULT_PERF_CONFIG, PERF_STORE_KEY, formatPerfReport, perf, perfEnabled, readConfig,
  resetPerf, sampleOnce, setPerfEnabled,
} from "../contents/extensions/perf-monitor.ts";
import statusFooter from "../contents/extensions/status-footer.ts";
import permissionBridge from "../contents/extensions/permission-bridge.ts";
import type { Component } from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

/**
 * Isolate the store from the operator's real deployed config: the store is
 * created on first use, so pointing the agent dir at a temp directory here
 * makes the tests independent of whatever config.json happens to exist.
 */
process.env.PI_CODING_AGENT_DIR = mkdtempSync(join(tmpdir(), "pi-perf-isolated-"));

interface Store {
  config: { recentSamples: number };
  spans: Map<string, { count: number; totalMs: number; maxMs: number; recent: number[] }>;
  gauges: Map<string, { last: number; max: number; min: number; count: number }>;
  counters: Map<string, number>;
  cpu: { samples: { count: number } };
  slowEvents: Array<{ name: string; at: number; ms: number }>;
}

function store(): Store {
  return (globalThis as Record<symbol, unknown>)[PERF_STORE_KEY] as Store;
}

/** Each test starts from an empty, enabled store so ordering cannot matter. */
function clean<T>(fn: () => T): T {
  setPerfEnabled(true);
  resetPerf();
  try {
    return fn();
  } finally {
    setPerfEnabled(true);
    resetPerf();
  }
}

test("spans accumulate count, total, max and recent samples", () => clean(() => {
  const recorder = perf();
  recorder.add("x", 1);
  recorder.add("x", 5);
  recorder.add("x", 3);
  const span = store().spans.get("x");
  assert.equal(span?.count, 3);
  assert.equal(span?.totalMs, 9);
  assert.equal(span?.maxMs, 5);
  assert.deepEqual(span?.recent, [1, 5, 3]);
}));

test("span wrappers return the value and keep throwing behaviour", () => clean(() => {
  const recorder = perf();
  assert.equal(recorder.span("sync", () => 7), 7);
  assert.equal(store().spans.get("sync")?.count, 1);
  assert.throws(() => recorder.span("boom", () => { throw new Error("kept"); }), /kept/);
  assert.equal(store().spans.get("boom")?.count, 1, "a failed span is still timed");
}));

test("async spans record on settle, not on call", async () => {
  setPerfEnabled(true);
  resetPerf();
  try {
    const recorder = perf();
    const value = await recorder.spanAsync("io", async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return "done";
    });
    assert.equal(value, "done");
    const span = store().spans.get("io");
    assert.equal(span?.count, 1);
    assert.ok((span?.totalMs ?? 0) >= 3, `measured the wait (${span?.totalMs}ms)`);
  } finally {
    resetPerf();
  }
});

test("disabling monitoring records nothing but still runs the work", () => clean(() => {
  setPerfEnabled(false);
  assert.equal(perfEnabled(), false);
  const recorder = perf();
  assert.equal(recorder.span("never", () => 3), 3, "the wrapped call is not skipped");
  recorder.add("never", 9);
  recorder.gauge("never", 9);
  recorder.count("never");
  assert.deepEqual([...store().spans.keys()], []);
  assert.deepEqual([...store().gauges.keys()], []);
  assert.deepEqual([...store().counters.keys()], []);
}));

test("the recent-sample window stays bounded", () => clean(() => {
  const recorder = perf();
  for (let index = 0; index < 1000; index += 1) recorder.add("bounded", index);
  const span = store().spans.get("bounded");
  assert.equal(span?.count, 1000, "totals still count every sample");
  assert.equal(span?.recent.length, store().config.recentSamples, "the window is capped");
  assert.equal(span?.maxMs, 999, "extremes are still tracked from totals");
}));

test("gauges keep last, min and max without storing samples", () => clean(() => {
  const recorder = perf();
  recorder.gauge("size", 10);
  recorder.gauge("size", 4);
  recorder.gauge("size", 40);
  assert.deepEqual(store().gauges.get("size"), { last: 40, max: 40, min: 4, count: 3 });
}));

test("report lists spans by total cost and honours the rate filter", () => clean(() => {
  const recorder = perf();
  recorder.add("cheap", 1);
  recorder.add("expensive", 100);
  recorder.add("expensive", 100);
  recorder.gauge("entries", 6500);
  recorder.count("writes", 3);
  const report = formatPerfReport({}, Date.now() + 60_000);
  assert.match(report, /span\s+count\s+rate\/s\s+total/);
  const expensive = report.indexOf("expensive");
  const cheap = report.indexOf("cheap");
  assert.ok(expensive >= 0 && cheap >= 0);
  assert.ok(expensive < cheap, "the costliest span is listed first");
  assert.match(report, /gauge\s+last\s+min\s+max/);
  assert.match(report, /counter\s+count\s+rate\/s/);
  const high = formatPerfReport({ minRatePerSecond: 100 }, Date.now() + 60_000);
  assert.doesNotMatch(high, /expensive|cheap/, "low-rate spans are filtered out");
}));

test("report says so when nothing was recorded", () => clean(() => {
  assert.match(formatPerfReport(), /no timed spans recorded/);
}));

test("the sampler reports lateness and CPU share", () => clean(() => {
  sampleOnce(undefined, 250);
  assert.equal(store().spans.get("event-loop.lag"), undefined, "the first sample only seeds");
  // Pretend the timer fired 40ms late.
  sampleOnce(performance.now() - 290, 250);
  const lag = store().spans.get("event-loop.lag");
  assert.equal(lag?.count, 1);
  assert.ok((lag?.maxMs ?? 0) >= 30, `lateness measured (${lag?.maxMs}ms)`);
  assert.equal(store().cpu.samples.count, 1);
  assert.equal(store().spans.has("cpu.busy-share"), false);
  const report = formatPerfReport();
  assert.match(report, /Process CPU \(100% = one core/);
  assert.match(report, /weighted mean [\d.]+%; recent p50 [\d.]+%/);
}));

test("slow-event timestamps are bounded, thresholded and cleared by reset", () => clean(() => {
  const recorder = perf();
  recorder.add("footer.render", 15);
  recorder.add("event-loop.lag", 49);
  assert.equal(store().slowEvents.length, 0);
  const before = Date.now();
  for (let i = 0; i < 70; i++) recorder.add("footer.render", 20);
  recorder.add("event-loop.lag", 100);
  assert.equal(store().slowEvents.length, 64);
  assert.ok(store().slowEvents.every((event) => event.at >= before && event.at <= Date.now()));
  assert.match(formatPerfReport(), /\d{4}-\d{2}-\d{2}T.*event-loop.lag 100.00ms/);
  resetPerf();
  assert.equal(store().slowEvents.length, 0);
}));

test("config falls back per key and never throws", async () => {
  await withTempDir(async (dir) => {
    const path = join(dir, "config.json");
    assert.deepEqual(readConfig(join(dir, "missing.json")), DEFAULT_PERF_CONFIG, "absent config is normal");

    await writeFile(path, "not json");
    assert.deepEqual(readConfig(path), DEFAULT_PERF_CONFIG, "invalid JSON falls back silently");

    await writeFile(path, JSON.stringify({ enabled: false, sampleIntervalMs: 1_000_000, recentSamples: 3 }));
    assert.deepEqual(readConfig(path), {
      enabled: false,
      sampleIntervalMs: DEFAULT_PERF_CONFIG.sampleIntervalMs,
      recentSamples: DEFAULT_PERF_CONFIG.recentSamples,
    }, "out-of-range values are ignored per key");
  });
});

test("the /perf command renders the report and toggles recording", async () => {
  await withTempAgentDir(async (agentDir) => {
    const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
    const commands = new Map<string, (args: string, ctx: ExtensionContext) => Promise<void>>();
    const editors: string[] = [];
    const notices: string[] = [];
    const context = {
      cwd: agentDir,
      mode: "tui",
      hasUI: true,
      sessionManager: { getSessionName: () => "test" },
      model: undefined,
      ui: {
        editor: async (title: string, prefill?: string) => { editors.push(`${title}\n${prefill}`); return undefined; },
        notify: (message: string) => notices.push(message),
        select: async () => undefined,
        setStatus: () => undefined,
        setFooter: () => undefined,
        theme: { fg: (_tone: string, text: string) => text },
      },
    } as unknown as ExtensionContext;

    const pi = {
      on(event: string, handler: (...args: unknown[]) => unknown) {
        const list = handlers.get(event) ?? [];
        list.push(handler);
        handlers.set(event, list);
        return () => undefined;
      },
      registerCommand(name: string, options: { handler: (args: string, ctx: ExtensionContext) => Promise<void> }) {
        commands.set(name, options.handler);
      },
    } as unknown as ExtensionAPI;

    perfMonitor(pi);
    await handlers.get("session_start")?.[0]?.({}, context);
    setPerfEnabled(true);
    resetPerf();
    perf().add("measured", 12);

    const run = commands.get("perf");
    assert.ok(run);
    await run("", context);
    assert.match(editors[0] ?? "", /measured/);
    assert.match(editors[0] ?? "", /read only/);

    await run("off", context);
    assert.equal(perfEnabled(), false);
    assert.match(notices.join("\n"), /disabled/);
    await run("on", context);
    assert.equal(perfEnabled(), true);

    await run("reset", context);
    assert.equal(store().spans.size, 0);

    await run("bogus", context);
    assert.match(notices.join("\n"), /Usage: \/perf/);

    await handlers.get("session_shutdown")?.[0]?.({}, context);
  });
});

test("the footer records its own render and the session cost walk", async () => {
  setPerfEnabled(true);
  resetPerf();
  try {
    let start: ((event: never, ctx: ExtensionContext) => unknown) | undefined;
    let footer: Component | undefined;
    const entries = Array.from({ length: 40 }, () => ({ type: "message", message: { usage: { cost: { total: 0.01 } } } }));
    const pi = {
      on: (name: string, handler: typeof start) => { if (name === "session_start") start = handler; },
      registerCommand: () => undefined,
      events: { on: () => () => undefined },
    } as unknown as ExtensionAPI;
    // A quota source with no data keeps this test about instrumentation.
    statusFooter(pi, { snapshot: () => undefined });
    const context = {
      mode: "tui", cwd: "/fixture",
      model: { id: "model", provider: "fixture", reasoning: false },
      thinkingLevel: "off",
      getContextUsage: () => ({ tokens: 1000, contextWindow: 100_000, percent: 1 }),
      sessionManager: { getSessionName: () => "session", getEntries: () => entries },
      ui: {
        setFooter: (factory: Parameters<ExtensionContext["ui"]["setFooter"]>[0]) => {
          footer = factory?.({ requestRender: () => undefined } as never,
            { fg: (_c: string, text: string) => text } as never,
            { getGitBranch: () => undefined, onBranchChange: () => () => undefined } as never) as Component;
        },
        notify: () => undefined,
      },
    } as unknown as ExtensionContext;
    assert.ok(start);
    await start({} as never, context);
    footer?.render(120);
    footer?.render(120);

    assert.equal(store().spans.get("footer.render")?.count, 2);
    assert.equal(store().spans.get("footer.cost")?.count, 2, "the O(entries) walk is measured");
    assert.equal(store().spans.get("footer.context-usage")?.count, 2);
    assert.equal(store().gauges.get("footer.session-entries")?.last, 40);
    assert.equal(store().spans.get("footer.mcp-row")?.count, 2);
  } finally {
    resetPerf();
  }
});

test("the result review records queue wait and dialog time", async () => {
  setPerfEnabled(true);
  resetPerf();
  try {
    const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
    const pi = {
      on(event: string, handler: (...args: unknown[]) => unknown) {
        const list = handlers.get(event) ?? [];
        list.push(handler);
        handlers.set(event, list);
        return () => undefined;
      },
      events: { on: () => () => undefined },
      registerCommand: () => undefined,
    } as unknown as ExtensionAPI;
    permissionBridge(pi);
    const context = {
      mode: "tui", cwd: "/fixture", hasUI: true,
      ui: { editor: async () => "reviewed text", notify: () => undefined, select: async () => undefined },
    } as unknown as ExtensionContext;
    handlers.get("session_start")?.[0]?.({}, context);

    const result = await handlers.get("tool_result")?.[0]?.({
      type: "tool_result", toolCallId: "call-1", toolName: "bash", input: { command: "ls" },
      content: [{ type: "text", text: "a\nb" }], details: undefined, isError: false,
    }, context) as { content?: Array<{ text?: string }> } | undefined;
    await result;

    assert.equal(store().counters.get("review.opened"), 1);
    assert.equal(store().spans.get("review.queue-wait")?.count, 1);
    assert.equal(store().spans.get("review.dialog")?.count, 1);
    assert.ok((store().gauges.get("review.cpu-ms")?.last ?? -1) >= 0);
    assert.ok((store().gauges.get("review.cpu-percent")?.last ?? -1) >= 0);
    assert.equal(store().gauges.get("review.result-chars")?.last, 3);
  } finally {
    resetPerf();
  }
});

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "pi-perf-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function withTempAgentDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "pi-perf-agent-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  try {
    return await fn(dir);
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
}
