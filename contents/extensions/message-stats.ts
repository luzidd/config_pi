import { Text } from "@earendil-works/pi-tui";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
export const MESSAGE_STATS_ENTRY = "message-stats";

interface UsageShape {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface MessageStats {
  timestamp: number;
  inputTokens: number;
  outputTokens: number;
  cacheTokens: number;
  durationMs: number;
  decodeMs: number;
  tokensPerSecond: number;
}

interface Timing {
  startedAt: number;
  firstTokenAt?: number;
}
export default function messageStats(pi: ExtensionAPI): void {
  const timings = new Map<number, Timing>();
  const pendingTimers = new Set<NodeJS.Timeout>();
  // Temporary workaround for Pi's missing post-persistence hook: message_end
  // extension handlers run before Pi renders and persists the assistant entry.
  // The timer keeps this stats entry after that message in the transcript.
  // Replace this with the upstream hook when Pi exposes one.
  const appendAfterMessagePersistence = (stats: MessageStats): void => {
    const timer = setTimeout(() => {
      pendingTimers.delete(timer);
      pi.appendEntry<MessageStats>(MESSAGE_STATS_ENTRY, stats);
    }, 0);
    pendingTimers.add(timer);
  };

  pi.registerEntryRenderer<MessageStats>(MESSAGE_STATS_ENTRY, (entry, _options, theme) => {
    const data = entry.data;
    if (!data) return undefined;
    return new Text(theme.fg("dim", formatMessageStats(data)), 0, 0);
  });

  pi.on("message_start", (event) => {
    if (event.message.role === "assistant") {
      timings.set(event.message.timestamp, { startedAt: performance.now() });
    }
  });

  pi.on("message_update", (event) => {
    if (event.message.role !== "assistant") return;
    const timing = timings.get(event.message.timestamp);
    if (!timing || timing.firstTokenAt !== undefined) return;
    if (event.assistantMessageEvent.type.endsWith("_delta")) {
      timing.firstTokenAt = performance.now();
    }
  });

  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    const usage = event.message.usage;
    const timing = timings.get(event.message.timestamp);
    timings.delete(event.message.timestamp);
    if (!usage || !timing) return;

    const endedAt = performance.now();
    const durationMs = Math.max(0, endedAt - timing.startedAt);
    const decodeMs = Math.max(0, endedAt - (timing.firstTokenAt ?? timing.startedAt));
    appendAfterMessagePersistence(makeMessageStats(usage, event.message.timestamp, durationMs, decodeMs));
  });
  pi.on("session_shutdown", () => {
    for (const timer of pendingTimers) clearTimeout(timer);
    pendingTimers.clear();
    timings.clear();
  });
}

export function makeMessageStats(
  usage: UsageShape,
  timestamp: number,
  durationMs: number,
  decodeMs: number,
): MessageStats {
  const safeDecodeMs = Math.max(0, decodeMs);
  return {
    timestamp,
    inputTokens: nonNegative(usage.input) + nonNegative(usage.cacheWrite),
    outputTokens: nonNegative(usage.output),
    cacheTokens: nonNegative(usage.cacheRead),
    durationMs,
    decodeMs: safeDecodeMs,
    tokensPerSecond: safeDecodeMs > 0 ? (nonNegative(usage.output) * 1000) / safeDecodeMs : 0,
  };
}

export function formatMessageStats(stats: MessageStats, date = new Date(stats.timestamp)): string {
  const time = formatLocalDateTime(date);
  const duration = (stats.durationMs / 1000).toFixed(1);
  const throughput = stats.tokensPerSecond.toFixed(1);
  return `${time} • in: ${formatTokens(stats.inputTokens)}, out: ${formatTokens(stats.outputTokens)}, cached: ${formatTokens(stats.cacheTokens)}, duration: ${duration}s, tk/s: ${throughput}`;
}

export function formatTokens(value: number): string {
  const count = Math.max(0, Math.round(value));
  if (count < 1000) return String(count);
  if (count < 10000) return `${(count / 1000).toFixed(1)}K`;
  if (count < 1000000) return `${Math.round(count / 1000)}K`;
  if (count < 10000000) return `${(count / 1000000).toFixed(1)}M`;
  return `${Math.round(count / 1000000)}M`;
}

function formatLocalDateTime(date: Date): string {
  const parts = new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get("year")}-${values.get("month")}-${values.get("day")} ${values.get("hour")}:${values.get("minute")}:${values.get("second")}`;
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}
