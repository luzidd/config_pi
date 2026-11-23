import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";

/**
 * Low-overhead performance monitor.
 *
 * Other extensions import `perf()` and wrap the exact work we suspect is hot.
 * A self-rescheduling sampler additionally measures event-loop lag and CPU
 * busy time, so a stall is visible even when no instrumented span covers it.
 * The store lives behind a `Symbol.for` key on `globalThis` because the loader
 * may hand each extension file its own module instance; the store must not
 * split in that case.
 */

export const PERF_STORE_KEY = Symbol.for("pi-perf-monitor/store/v2");
const CONFIG_BASENAME = "perf-monitor";

export interface PerfConfig {
  /** Master switch. When false every recorder call is a single boolean test. */
  enabled: boolean;
  /** Event-loop lag sampler period in ms; 0 disables sampling. */
  sampleIntervalMs: number;
  /** Number of recent durations kept per span for percentiles. */
  recentSamples: number;
}

export const DEFAULT_PERF_CONFIG: PerfConfig = {
  enabled: true,
  sampleIntervalMs: 250,
  recentSamples: 256,
};

interface SpanStats {
  count: number;
  totalMs: number;
  maxMs: number;
  recent: number[];
  recentHead: number;
  recentFull: boolean;
}

export interface GaugeStats {
  last: number;
  max: number;
  min: number;
  count: number;
}

interface PerfStore {
  config: PerfConfig;
  startedAtMs: number;
  spans: Map<string, SpanStats>;
  gauges: Map<string, GaugeStats>;
  counters: Map<string, number>;
  /** Cumulative process CPU milliseconds at the previous sample. */
  cpuMsBefore: number | undefined;
  cpu: { samples: SpanStats; busyMs: number; wallMs: number };
  slowEvents: Array<{ name: string; at: number; ms: number }>;
}

function processCpuMs(): number {
  const usage = process.cpuUsage();
  return (usage.user + usage.system) / 1000;
}

export interface PerfRecorder {
  readonly enabled: boolean;
  /** Record one duration. */
  add(name: string, ms: number): void;
  /** Time `fn`, record it under `name`, and return its value. */
  span<T>(name: string, fn: () => T): T;
  /** Time an async `fn`, record it under `name`, and return its result. */
  spanAsync<T>(name: string, fn: () => Promise<T>): Promise<T>;
  /** Track a changing size-like value (entries, bytes) without keeping samples. */
  gauge(name: string, value: number): void;
  /** Count an event. */
  count(name: string, by?: number): void;
}

function emptySpan(): SpanStats {
  return { count: 0, totalMs: 0, maxMs: 0, recent: [], recentHead: 0, recentFull: false };
}

function createStore(config: PerfConfig): PerfStore {
  return {
    config,
    startedAtMs: Date.now(),
    spans: new Map(),
    gauges: new Map(),
    counters: new Map(),
    cpuMsBefore: undefined,
    cpu: { samples: emptySpan(), busyMs: 0, wallMs: 0 },
    slowEvents: [],
  };
}

function loadStore(): PerfStore {
  const global = globalThis as Record<symbol, unknown>;
  let store = global[PERF_STORE_KEY] as PerfStore | undefined;
  if (!store) {
    store = createStore(readConfig(configPath()));
    global[PERF_STORE_KEY] = store;
  }
  return store;
}

function addSpan(store: PerfStore, name: string, ms: number, cap: number): void {
  let span = store.spans.get(name);
  if (!span) store.spans.set(name, span = emptySpan());
  span.count += 1;
  span.totalMs += ms;
  if (ms > span.maxMs) span.maxMs = ms;
  if (span.recent.length < cap) {
    span.recent.push(ms);
  } else {
    span.recent[span.recentHead] = ms;
    span.recentHead = (span.recentHead + 1) % cap;
  }
  if (span.recentHead === 0) span.recentFull = true;
  // Retain only bounded, numeric diagnostics—never tool inputs or results.
  const threshold = name === "footer.render" ? 16 : name === "event-loop.lag" ? 50 : Infinity;
  if (ms >= threshold) {
    store.slowEvents.push({ name, at: Date.now(), ms });
    if (store.slowEvents.length > 64) store.slowEvents.shift();
  }
}

const noop: PerfRecorder = {
  enabled: false,
  add() {},
  span(_name, fn) { return fn(); },
  spanAsync(_name, fn) { return fn(); },
  gauge() {},
  count() {},
};

class StoreRecorder implements PerfRecorder {
  private readonly store: PerfStore;

  constructor(store: PerfStore) {
    this.store = store;
  }

  get enabled(): boolean {
    return this.store.config.enabled;
  }

  add(name: string, ms: number): void {
    if (!this.store.config.enabled) return;
    addSpan(this.store, name, Number.isFinite(ms) && ms >= 0 ? ms : 0, this.store.config.recentSamples);
  }

  span<T>(name: string, fn: () => T): T {
    if (!this.store.config.enabled) return fn();
    const started = performance.now();
    try {
      return fn();
    } finally {
      this.add(name, performance.now() - started);
    }
  }

  spanAsync<T>(name: string, fn: () => Promise<T>): Promise<T> {
    if (!this.store.config.enabled) return fn();
    const started = performance.now();
    return fn().finally(() => { this.add(name, performance.now() - started); });
  }

  gauge(name: string, value: number): void {
    if (!this.store.config.enabled || !Number.isFinite(value)) return;
    const current = this.store.gauges.get(name);
    if (!current) {
      this.store.gauges.set(name, { last: value, max: value, min: value, count: 1 });
      return;
    }
    current.last = value;
    current.count += 1;
    if (value > current.max) current.max = value;
    if (value < current.min) current.min = value;
  }

  count(name: string, by = 1): void {
    if (!this.store.config.enabled) return;
    this.store.counters.set(name, (this.store.counters.get(name) ?? 0) + by);
  }
}

export function perf(): PerfRecorder {
  const store = loadStore();
  return store.config.enabled ? new StoreRecorder(store) : noop;
}

export function perfEnabled(): boolean {
  return loadStore().config.enabled;
}

export function setPerfEnabled(enabled: boolean): void {
  loadStore().config.enabled = enabled;
}

export function resetPerf(): void {
  const store = loadStore();
  store.spans.clear();
  store.gauges.clear();
  store.counters.clear();
  store.startedAtMs = Date.now();
  store.cpuMsBefore = undefined;
  store.cpu = { samples: emptySpan(), busyMs: 0, wallMs: 0 };
  store.slowEvents.length = 0;
}

/**
 * Sample event-loop lag and CPU busy time once. Called on a timer by the
 * extension; exported so tests can drive it without waiting on real time.
 */
export function sampleOnce(previousAtMs: number | undefined, intervalMs: number): void {
  const store = loadStore();
  if (!store.config.enabled) return;
  const now = performance.now();
  const cpuMs = processCpuMs();
  if (previousAtMs === undefined) {
    store.cpuMsBefore = cpuMs;
    return;
  }
  const wallMs = now - previousAtMs;
  const lag = wallMs - intervalMs;
  // A positive lag means the timer fired late: something else held the loop.
  if (lag > 0) addSpan(store, "event-loop.lag", lag, store.config.recentSamples);
  if (store.cpuMsBefore !== undefined && wallMs > 0) {
    const busyMs = Math.max(0, cpuMs - store.cpuMsBefore);
    const busy = (busyMs / wallMs) * 100;
    // Process-wide CPU can exceed one core; do not clamp it to 100%.
    store.cpu.busyMs += busyMs;
    store.cpu.wallMs += wallMs;
    const samples = store.cpu.samples;
    samples.count += 1;
    samples.maxMs = Math.max(samples.maxMs, busy);
    if (samples.recent.length < store.config.recentSamples) samples.recent.push(busy);
    else {
      samples.recent[samples.recentHead] = busy;
      samples.recentHead = (samples.recentHead + 1) % store.config.recentSamples;
    }
  }
  store.cpuMsBefore = cpuMs;
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.floor(fraction * sorted.length));
  return sorted[index] ?? 0;
}

function rate(count: number, windowMs: number): number {
  return windowMs > 0 ? (count / windowMs) * 1000 : 0;
}

function formatMs(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(2)}s`;
  if (value >= 1) return `${value.toFixed(2)}ms`;
  return `${(value * 1000).toFixed(0)}us`;
}

export interface PerfReportOptions {
  /** Only list spans at or above this rate per second. */
  minRatePerSecond?: number;
}

/** Build a plain-text report. Percentiles come from the kept recent samples. */
export function formatPerfReport(options: PerfReportOptions = {}, now = Date.now()): string {
  const store = loadStore();
  const windowMs = Math.max(1, now - store.startedAtMs);
  const header = [
    `Perf report over ${formatMs(windowMs)} (enabled: ${store.config.enabled}; sampler: ${store.config.sampleIntervalMs}ms)`,
    "",
    "span                    count    rate/s    total      p50       p95       max",
  ];
  const rows = [...store.spans.entries()]
    .map(([name, span]) => ({
      name,
      count: span.count,
      perSecond: rate(span.count, windowMs),
      total: span.totalMs,
      p50: percentile([...span.recent].sort((a, b) => a - b), 0.5),
      p95: percentile([...span.recent].sort((a, b) => a - b), 0.95),
      max: span.maxMs,
    }))
    .filter((row) => row.perSecond >= (options.minRatePerSecond ?? 0))
    .sort((a, b) => b.total - a.total);

  if (rows.length === 0) header.push("  no timed spans recorded");
  for (const row of rows) {
    header.push(
      `${row.name.padEnd(22)} ${String(row.count).padStart(7)} ${row.perSecond.toFixed(1).padStart(9)} ` +
      `${formatMs(row.total).padStart(9)} ${formatMs(row.p50).padStart(9)} ${formatMs(row.p95).padStart(9)} ${formatMs(row.max).padStart(9)}`,
    );
  }

  if (store.cpu.samples.count > 0) {
    const sorted = [...store.cpu.samples.recent].sort((a, b) => a - b);
    const pct = (value: number) => `${value.toFixed(2)}%`;
    header.push("", "Process CPU (100% = one core; not a duration)",
      `weighted mean ${pct(store.cpu.busyMs / store.cpu.wallMs * 100)}; recent p50 ${pct(percentile(sorted, 0.5))}; recent p95 ${pct(percentile(sorted, 0.95))}; max ${pct(store.cpu.samples.maxMs)}`);
  }
  if (store.slowEvents.length > 0) {
    header.push("", "Recent slow events (end timestamps; correlation is not causation)");
    for (const event of store.slowEvents) {
      header.push(`${new Date(event.at).toISOString()} ${event.name} ${formatMs(event.ms)}`);
    }
  }
  header.push("", "Nested spans overlap; async spans include waiting; rates are window averages.");

  if (store.gauges.size > 0) {
    header.push("", "gauge                   last        min         max");
    for (const [name, gauge] of store.gauges) {
      header.push(`${name.padEnd(22)} ${String(gauge.last).padStart(9)} ${String(gauge.min).padStart(11)} ${String(gauge.max).padStart(11)}`);
    }
  }
  if (store.counters.size > 0) {
    header.push("", "counter                 count       rate/s");
    for (const [name, count] of store.counters) {
      header.push(`${name.padEnd(22)} ${String(count).padStart(9)} ${rate(count, windowMs).toFixed(1).padStart(11)}`);
    }
  }
  return header.join("\n");
}

export function configPath(agentDir = getAgentDir()): string {
  return join(agentDir, "extensions", CONFIG_BASENAME, "config.json");
}

/** Missing config is normal; unreadable or invalid values warn per key. */
export function readConfig(path: string): PerfConfig {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? DEFAULT_PERF_CONFIG : { ...DEFAULT_PERF_CONFIG };
  }
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    const config = { ...DEFAULT_PERF_CONFIG };
    if (typeof value.enabled === "boolean") config.enabled = value.enabled;
    if (typeof value.sampleIntervalMs === "number" && Number.isInteger(value.sampleIntervalMs)
      && value.sampleIntervalMs >= 0 && value.sampleIntervalMs <= 60_000) config.sampleIntervalMs = value.sampleIntervalMs;
    if (typeof value.recentSamples === "number" && Number.isInteger(value.recentSamples)
      && value.recentSamples >= 16 && value.recentSamples <= 4096) config.recentSamples = value.recentSamples;
    return config;
  } catch {
    return { ...DEFAULT_PERF_CONFIG };
  }
}

export default function perfMonitor(pi: ExtensionAPI): void {
  let activeContext: ExtensionContext | undefined;
  let timer: NodeJS.Timeout | undefined;
  let previousSampleMs: number | undefined;

  const stopSampler = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    previousSampleMs = undefined;
  };

  const startSampler = () => {
    stopSampler();
    const store = loadStore();
    const interval = store.config.sampleIntervalMs;
    if (!store.config.enabled || interval <= 0) return;
    const tick = () => {
      if (!loadStore().config.enabled) return;
      const previous = previousSampleMs;
      sampleOnce(previous, interval);
      previousSampleMs = performance.now();
      timer = setTimeout(tick, interval);
      timer.unref?.();
    };
    sampleOnce(undefined, interval);
    previousSampleMs = performance.now();
    timer = setTimeout(tick, interval);
    timer.unref?.();
  };

  pi.on("session_start", (_event, ctx) => {
    activeContext = ctx;
    startSampler();
  });

  pi.on("session_shutdown", () => {
    stopSampler();
    activeContext = undefined;
  });

  pi.registerCommand("perf", {
    description: "Show measured hot paths; subcommands: on, off, reset, slow, all",
    handler: async (args, ctx) => {
      const sub = args.trim().toLowerCase();
      if (sub === "on" || sub === "off") {
        setPerfEnabled(sub === "on");
        if (sub === "on") startSampler(); else stopSampler();
        ctx.ui.notify(`Performance monitoring ${sub === "on" ? "enabled" : "disabled"}.`, "info");
        return;
      }
      if (sub === "reset") {
        resetPerf();
        ctx.ui.notify("Performance counters cleared.", "info");
        return;
      }
      if (sub !== "" && sub !== "all" && sub !== "slow") {
        ctx.ui.notify("Usage: /perf [on|off|reset|all|slow]", "warning");
        return;
      }
      if (!activeContext) activeContext = ctx;
      const report = formatPerfReport({ minRatePerSecond: sub === "slow" ? 0.5 : 0 });
      if (ctx.mode !== "tui") {
        ctx.ui.notify(report, "info");
        return;
      }
      // Read-only view; editing cannot change what was measured.
      await ctx.ui.editor(
        "Performance report (read only; p50/p95 use the most recent kept samples; submit or cancel to close)",
        report,
      );
    },
  });
}
