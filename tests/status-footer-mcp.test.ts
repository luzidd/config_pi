import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import statusFooter, {
  DEFAULT_MCP_FOOTER_STYLE, MCP_STATUS_EVENT, formatMcpRow, layoutMcpRow, loadMcpFooterStyle,
  normalizeMcpStatus, parseMcpFooterStyle, type QuotaSource,
} from "../contents/extensions/status-footer.ts";

function server(name: string, status = "connected", toolCount: unknown = 151) {
  return { name, status, toolCount, disabled: false };
}
function snapshot(servers: unknown[]) { return { version: 1, servers }; }

test("MCP projection excludes disabled servers, copies display fields, and keeps lazy/blocked states unavailable", () => {
  const input = snapshot([
    server("live"), ...["cached", "not-connected", "failed", "needs-auth", "blocked"].map((state) => server(state, state)),
    { ...server("off"), disabled: true }, server("also-off", "disabled"),
  ]);
  const projected = normalizeMcpStatus(input);
  assert.equal(projected?.length, 6);
  assert.equal(formatMcpRow(projected, 200), "MCP (1/6): live(151) · cached · not-connected · failed · needs-auth · blocked");
  input.servers[0] = server("changed");
  assert.equal(projected?.[0]?.name, "live");
  assert.equal(formatMcpRow(normalizeMcpStatus(snapshot([server("off", "disabled")])), 80), undefined);
  assert.equal(formatMcpRow(normalizeMcpStatus(snapshot([])), 80), undefined);
});

test("MCP unknown snapshot differs from zero servers and never fabricates counts", () => {
  for (const value of [null, {}, { version: 2, servers: [] }, snapshot([server("bad", "future")]), snapshot([server("same"), server("same")])]) {
    assert.equal(normalizeMcpStatus(value), undefined);
    assert.equal(formatMcpRow(normalizeMcpStatus(value), 80), "MCP (?)");
  }
  for (const count of [undefined, null, -1, 1.5, Infinity, NaN, "151"]) {
    const entry = { ...server("live"), toolCount: count };
    assert.equal(formatMcpRow(normalizeMcpStatus(snapshot([entry])), 80), "MCP (1/1): live(?)");
  }
  assert.equal(formatMcpRow(normalizeMcpStatus(snapshot([server("live", "connected", 0)])), 80), "MCP (1/1): live(0)");
});

test("MCP names are bounded terminal-safe labels; configuration and errors are discarded", () => {
  const projected = normalizeMcpStatus(snapshot([{
    ...server("forgejo\u001b[31m\n\u202e公司"),
    url: "https://private.invalid/?token=fixture-secret", headers: { Authorization: "fixture-secret" },
    blockedReason: "fixture-secret", scope: "project",
  }]));
  const row = formatMcpRow(projected, 200) ?? "";
  assert.doesNotMatch(row, /[\u0000-\u001f\u007f-\u009f\u202e]|fixture-secret|private|https|p:/);
  assert.deepEqual(Object.keys(projected?.[0] ?? {}).sort(), ["connected", "name", "toolCount"]);
  const endpointName = normalizeMcpStatus(snapshot([server("https://private.invalid/?token=fixture-secret")]));
  assert.equal(formatMcpRow(endpointName, 80), "MCP (1/1): server(151)");
  const long = normalizeMcpStatus(snapshot([server("公".repeat(100))]));
  assert.ok(visibleWidth(long?.[0]?.name ?? "") <= 48);
});

test("MCP width policy drops unavailable names first, then whole connected entries with omission count", () => {
  const entries = normalizeMcpStatus(snapshot([server("offline", "cached"), server("alpha", "connected", 3), server("beta", "connected", 7)]));
  const available = "MCP (2/3): alpha(3) · beta(7)";
  assert.equal(formatMcpRow(entries, visibleWidth(available)), available);
  assert.equal(formatMcpRow(entries, 28), "MCP (2/3): alpha(3) · … +1");
  assert.equal(formatMcpRow(entries, 20), "MCP (2/3): … +2");
  assert.equal(formatMcpRow(entries, 9), "MCP (2/3)");
  for (let width = 0; width < 100; width++) {
    assert.ok(visibleWidth(formatMcpRow(entries, width) ?? "") <= width);
    assert.ok(visibleWidth(formatMcpRow(undefined, width) ?? "") <= width);
  }
  const wide = normalizeMcpStatus(snapshot([server("公司"), server("équipe"), server("pending", "not-connected")]));
  for (let width = 0; width < 80; width++) assert.ok(visibleWidth(formatMcpRow(wide, width) ?? "") <= width);
});

test("MCP uses one colon and uniform middle dots across availability groups", () => {
  const offline = normalizeMcpStatus(snapshot([server("forgejo", "cached"), server("radius", "not-connected")]));
  assert.equal(formatMcpRow(offline, 100), "MCP (0/2): forgejo · radius");
  const mixed = normalizeMcpStatus(snapshot([server("forgejo", "cached"), server("radius", "connected", 111)]));
  assert.equal(formatMcpRow(mixed, 100), "MCP (1/2): radius(111) · forgejo");
  assert.equal(formatMcpRow(mixed, 9), "MCP (1/2)");
});

function harness(options: { theme?: { fg(color: string, text: string): string }; stylePath?: string } = {}) {
  const handlers = new Map<string, (event: never, ctx: never) => unknown>();
  const listeners = new Set<(data: unknown) => void>();
  let refreshes = 0;
  let branchDisposals = 0;
  let footer: (Component & { dispose?(): void }) | undefined;
  const pi = {
    on: (name: string, callback: (event: never, ctx: never) => unknown) => { handlers.set(name, callback); },
    registerCommand: () => undefined,
    events: {
      on: (name: string, callback: (data: unknown) => void) => {
        assert.equal(name, MCP_STATUS_EVENT);
        listeners.add(callback);
        return () => { listeners.delete(callback); };
      },
    },
  } as unknown as ExtensionAPI;
  const context = {
    mode: "tui", cwd: "/fixture", model: { id: "model", provider: "fixture" },
    getContextUsage: () => ({ tokens: 10000, percent: 5, contextWindow: 200000 }),
    sessionManager: { getSessionName: () => "session", getEntries: () => [] },
    ui: {
      setFooter: (factory: Parameters<ExtensionContext["ui"]["setFooter"]>[0]) => {
        footer?.dispose?.();
        footer = factory?.(
          { requestRender: () => { refreshes++; } } as never,
          (options.theme ?? { fg: (_color: string, text: string) => text }) as never,
          { getGitBranch: () => "main", onBranchChange: () => () => { branchDisposals++; } } as never,
        );
      },
    },
  } as unknown as ExtensionContext;
  const source: QuotaSource = { snapshot: () => undefined };
  statusFooter(pi, source, async () => undefined, options.stylePath);
  return {
    listeners,
    emit: (value: unknown) => { for (const listener of listeners) listener(value); },
    event: async (name: string) => { await handlers.get(name)?.({} as never, context as never); },
    rows: () => footer?.render(120) ?? [],
    refreshes: () => refreshes,
    branchDisposals: () => branchDisposals,
    dispose: () => footer?.dispose?.(),
  };
}

test("MCP feed received before session start survives installation; updates preserve the first two rows", async () => {
  const h = harness();
  assert.equal(h.listeners.size, 1);
  h.emit(snapshot([server("forgejo", "cached")]));
  await h.event("session_start");
  const rows = h.rows();
  assert.equal(rows[2], "MCP (0/1): forgejo");
  h.emit(snapshot([server("forgejo", "connected", 151)]));
  assert.deepEqual(h.rows().slice(0, 2), rows.slice(0, 2));
  assert.equal(h.rows()[2], "MCP (1/1): forgejo(151)");
  h.emit(snapshot([server("forgejo", "connected", 152)]));
  assert.equal(h.rows()[2], "MCP (1/1): forgejo(152)");
  assert.equal(h.refreshes(), 2);
  h.emit(snapshot([]));
  assert.equal(h.rows().length, 2);
  h.emit({ version: 2, servers: [] });
  assert.equal(h.rows()[2], "MCP (?)");
  await h.event("session_shutdown");
  assert.equal(h.listeners.size, 0);
  assert.equal(h.branchDisposals(), 1);
  await h.event("session_start");
  assert.equal(h.listeners.size, 1);
  assert.equal(h.rows()[2], "MCP (?)");
  h.emit(snapshot([server("new-session")]));
  assert.equal(h.rows()[2], "MCP (1/1): new-session(151)");
  await h.event("session_shutdown");
});

test("disposing footer stops UI renders without losing the snapshot subscription", async () => {
  const h = harness();
  await h.event("session_start");
  h.dispose();
  h.dispose();
  assert.equal(h.branchDisposals(), 1);
  h.emit(snapshot([server("live")]));
  assert.equal(h.refreshes(), 0);
  assert.equal(h.listeners.size, 1);
  await h.event("session_shutdown");
  assert.equal(h.listeners.size, 0);
});

test("MCP footer colors come from config with per-key fallback", () => {
  assert.deepEqual(parseMcpFooterStyle(undefined), { style: DEFAULT_MCP_FOOTER_STYLE, invalid: [] });
  assert.deepEqual(
    parseMcpFooterStyle({ mcp: { connected: "accent", summary: "muted", unavailable: "warning" } }),
    { style: { summary: "muted", connected: "accent", unavailable: "warning" }, invalid: [] },
  );
  assert.deepEqual(
    parseMcpFooterStyle({ mcp: { connected: "magenta", summary: 3, unavailable: "dim", extra: "success" } }),
    { style: { summary: "dim", connected: "success", unavailable: "dim" }, invalid: ["mcp.summary", "mcp.connected"] },
  );
  // Unknown keys are ignored rather than treated as errors.
  assert.deepEqual(parseMcpFooterStyle({ other: { connected: "accent" } }), { style: DEFAULT_MCP_FOOTER_STYLE, invalid: [] });
});

test("missing style config is silent; malformed config warns and keeps defaults", async () => {
  const root = await mkdtemp(join(tmpdir(), "mcp-footer-style-"));
  try {
    const missing = join(root, "missing.json");
    assert.deepEqual(loadMcpFooterStyle(missing), { style: DEFAULT_MCP_FOOTER_STYLE });

    const bad = join(root, "bad.json");
    await writeFile(bad, "{ not json");
    const broken = loadMcpFooterStyle(bad);
    assert.deepEqual(broken.style, DEFAULT_MCP_FOOTER_STYLE);
    assert.match(broken.warning ?? "", /not valid JSON/);

    const partial = join(root, "partial.json");
    await writeFile(partial, JSON.stringify({ mcp: { connected: "nope" } }));
    const invalid = loadMcpFooterStyle(partial);
    assert.deepEqual(invalid.style, DEFAULT_MCP_FOOTER_STYLE);
    assert.match(invalid.warning ?? "", /mcp\.connected/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("row segments mark connected, unavailable, and summary text separately", () => {
  const mixed = normalizeMcpStatus(snapshot([server("alpha", "connected", 3), server("offline", "cached")]));
  const segments = layoutMcpRow(mixed, 200) ?? [];
  assert.deepEqual(
    segments.map((segment) => [segment.tone, segment.text]),
    [["summary", "MCP (1/2)"], ["summary", ": "], ["connected", "alpha(3)"], ["summary", " · "], ["unavailable", "offline"]],
  );
  assert.equal(layoutMcpRow(undefined, 80)?.[0]?.tone, "summary");
  assert.equal(layoutMcpRow([], 80), undefined);
});

test("configured colors style only their segments and keep the row width", async () => {
  const root = await mkdtemp(join(tmpdir(), "mcp-footer-render-"));
  try {
    const stylePath = join(root, "config.json");
    await writeFile(stylePath, JSON.stringify({ mcp: { connected: "success", unavailable: "muted", summary: "dim" } }));
    const painted: Array<[string, string]> = [];
    const h = harness({
      stylePath,
      theme: { fg: (color: string, text: string) => { painted.push([color, text]); return text; } },
    });
    await h.event("session_start");
    h.emit(snapshot([server("alpha", "connected", 3), server("offline", "cached")]));
    const rows = h.rows();
    assert.equal(rows[2], "MCP (1/2): alpha(3) · offline");
    assert.ok(painted.some(([color, text]) => color === "success" && text === "alpha(3)"));
    assert.ok(painted.some(([color, text]) => color === "muted" && text === "offline"));
    assert.ok(painted.some(([color, text]) => color === "dim" && text === "MCP (1/2)"));
    const plain = formatMcpRow(normalizeMcpStatus(snapshot([server("alpha", "connected", 3), server("offline", "cached")])), 120);
    assert.ok(visibleWidth(rows[2] ?? "") <= visibleWidth(plain ?? ""));
    await h.event("session_shutdown");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
