import assert from "node:assert/strict";
import test from "node:test";
import { formatMessageStats, formatTokens, makeMessageStats } from "../contents/extensions/message-stats.ts";

test("formats the labeled per-message statistics line", () => {
  const line = formatMessageStats({
    timestamp: Date.UTC(2026, 8, 26, 10, 19, 3),
    inputTokens: 489,
    outputTokens: 149,
    cacheTokens: 217000,
    durationMs: 3600,
    decodeMs: 3850,
    tokensPerSecond: 38.7012987,
  }, new Date(Date.UTC(2026, 8, 26, 10, 19, 3)));
  assert.match(line, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} • in: 489, out: 149, cached: 217K, duration: 3\.6s, tk\/s: 38\.7$/);
});

test("counts cache writes as new input and cache reads as cached input", () => {
  const stats = makeMessageStats({ input: 489, output: 149, cacheRead: 200000, cacheWrite: 17000 }, 0, 3600, 3850);
  assert.deepEqual(stats, {
    timestamp: 0,
    inputTokens: 17489,
    outputTokens: 149,
    cacheTokens: 200000,
    durationMs: 3600,
    decodeMs: 3850,
    tokensPerSecond: 149 * 1000 / 3850,
  });
});

test("formats compact token counts", () => {
  assert.equal(formatTokens(0), "0");
  assert.equal(formatTokens(489), "489");
  assert.equal(formatTokens(217000), "217K");
  assert.equal(formatTokens(1200000), "1.2M");
});
