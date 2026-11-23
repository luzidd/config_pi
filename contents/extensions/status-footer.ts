import { readFileSync } from "node:fs";
import { join } from "node:path";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { copyToClipboard, getAgentDir, type ExtensionAPI, type ExtensionContext, type ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";
import { ProviderQuotaCoordinator, type ProviderQuotaSnapshot, type QuotaSource, type RawQuotaResponse } from "./status-quota.ts";
import { perf } from "./perf-monitor.ts";
export type { ProviderQuotaSnapshot, QuotaSource } from "./status-quota.ts";

const PROVIDER_LABELS: Record<string, string> = {
  "openai-codex": "OpenAI Codex",
  "opencode-go": "OpenCode Go",
  zai: "z.AI",
};

interface CostTotals {
  total: number;
}

const STATUS_COLUMN_WIDTHS: number[] = [0.45, 0.20, 0.35];
const QUOTA_REFRESH_DEBOUNCE_MS = 30_000;
// Public versioned feed; no adapter runtime import or separate MCP client.
export const MCP_STATUS_EVENT = "pi-mcp-adapter/status/v1";

export interface McpFooterServer {
  readonly name: string;
  readonly connected: boolean;
  readonly toolCount?: number;
}

export function normalizeMcpStatus(value: unknown): readonly McpFooterServer[] | undefined {
  const snapshot = asRecord(value);
  if (snapshot?.version !== 1 || !Array.isArray(snapshot.servers)) return undefined;
  const states = new Set(["connected", "cached", "not-connected", "failed", "needs-auth", "blocked", "disabled"]);
  const names = new Set<string>();
  const servers: McpFooterServer[] = [];
  for (const value of snapshot.servers) {
    const server = asRecord(value);
    if (!server || typeof server.name !== "string" || !server.name || names.has(server.name)
      || typeof server.status !== "string" || !states.has(server.status) || typeof server.disabled !== "boolean") return undefined;
    names.add(server.name);
    if (server.disabled || server.status === "disabled") continue;
    // Copy only display fields. Never retain definitions, errors, or credentials.
    const label = /[:/\\?=@]/.test(server.name) ? "server"
      : server.name.replace(/[^\p{L}\p{N}\p{M}_.-]/gu, "-").replace(/-+/g, "-");
    const name = truncateToWidth(label, 48, "…") || "server";
    const toolCount = typeof server.toolCount === "number" && Number.isSafeInteger(server.toolCount) && server.toolCount >= 0
      ? server.toolCount : undefined;
    servers.push({ name, connected: server.status === "connected", toolCount });
  }
  return servers;
}

export type McpColorToken = "dim" | "muted" | "text" | "accent" | "success" | "warning" | "error";

const MCP_COLOR_TOKENS: readonly McpColorToken[] = ["dim", "muted", "text", "accent", "success", "warning", "error"];

/** One row is composed of segments so each state can carry its own color. */
export interface McpRowSegment {
  readonly tone: "summary" | "connected" | "unavailable";
  readonly text: string;
}

export interface McpFooterStyle {
  readonly summary: McpColorToken;
  readonly connected: McpColorToken;
  readonly unavailable: McpColorToken;
}

export const DEFAULT_MCP_FOOTER_STYLE: McpFooterStyle = {
  summary: "dim",
  connected: "success",
  unavailable: "dim",
};

/** Invalid or missing entries fall back per key; unknown keys are reported. */
export function parseMcpFooterStyle(value: unknown): { style: McpFooterStyle; invalid: readonly string[] } {
  const mcp = asRecord(asRecord(value)?.mcp);
  const invalid: string[] = [];
  const pick = (key: keyof McpFooterStyle): McpColorToken => {
    const candidate = mcp?.[key];
    if (candidate === undefined) return DEFAULT_MCP_FOOTER_STYLE[key];
    if (typeof candidate === "string" && (MCP_COLOR_TOKENS as readonly string[]).includes(candidate)) {
      return candidate as McpColorToken;
    }
    invalid.push(`mcp.${key}`);
    return DEFAULT_MCP_FOOTER_STYLE[key];
  };
  return {
    style: { summary: pick("summary"), connected: pick("connected"), unavailable: pick("unavailable") },
    invalid,
  };
}

// Missing configuration is normal; unreadable or invalid configuration is not.
export function loadMcpFooterStyle(
  path: string,
): { style: McpFooterStyle; warning?: string } {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { style: DEFAULT_MCP_FOOTER_STYLE }
      : { style: DEFAULT_MCP_FOOTER_STYLE, warning: `MCP footer colors unreadable at ${path}; using defaults.` };
  }
  try {
    const { style, invalid } = parseMcpFooterStyle(JSON.parse(text));
    return invalid.length > 0
      ? { style, warning: `MCP footer colors ignored for ${invalid.join(", ")}; using defaults there.` }
      : { style };
  } catch {
    return { style: DEFAULT_MCP_FOOTER_STYLE, warning: `MCP footer colors are not valid JSON at ${path}; using defaults.` };
  }
}

export function layoutMcpRow(
  servers: readonly McpFooterServer[] | undefined,
  width: number,
): readonly McpRowSegment[] | undefined {
  if (servers?.length === 0) return undefined;
  if (!servers) return [{ tone: "summary", text: truncateToWidth("MCP (?)", Math.max(0, width), "…") }];
  const connected = servers.filter((server) => server.connected).map((server) => `${server.name}(${server.toolCount ?? "?"})`);
  const unavailable = servers.filter((server) => !server.connected).map((server) => server.name);
  const summary = `MCP (${connected.length}/${servers.length})`;
  const availableRow = summary + (connected.length ? `: ${connected.join(" · ")}` : "");
  if (visibleWidth(availableRow) <= width) {
    const segments: McpRowSegment[] = [{ tone: "summary", text: summary }];
    let row = summary;
    connected.forEach((entry, index) => {
      const separator = index === 0 ? ": " : " · ";
      segments.push({ tone: "summary", text: separator }, { tone: "connected", text: entry });
      row += separator + entry;
    });
    for (const [index, name] of unavailable.entries()) {
      const separator = connected.length === 0 && index === 0 ? ": " : " · ";
      if (visibleWidth(row + separator + name) > width) break;
      segments.push({ tone: "summary", text: separator }, { tone: "unavailable", text: name });
      row += separator + name;
    }
    return segments;
  }
  // Unavailable names are gone before any connected entry is omitted.
  const truncated = truncateToWidth(summary, Math.max(0, width), "…");
  // At iteration `kept`, the candidate shows entries before `kept` plus the
  // remaining count, so a fitting candidate keeps exactly those entries.
  let keptEntries: string[] | undefined;
  let omitted = 0;
  let prefix = summary;
  for (let kept = 0; kept < connected.length; kept++) {
    const candidate = `${prefix}${kept ? " · " : ": "}… +${connected.length - kept}`;
    if (visibleWidth(candidate) > width) break;
    keptEntries = connected.slice(0, kept);
    omitted = connected.length - kept;
    prefix += (kept ? " · " : ": ") + connected[kept];
  }
  if (!keptEntries) return [{ tone: "summary", text: truncated }];
  if (keptEntries.length === 0) return [{ tone: "summary", text: `${summary}: … +${omitted}` }];
  const segments: McpRowSegment[] = [{ tone: "summary", text: summary }];
  keptEntries.forEach((entry, index) => {
    segments.push({ tone: "summary", text: index === 0 ? ": " : " · " }, { tone: "connected", text: entry });
  });
  segments.push({ tone: "summary", text: ` · … +${omitted}` });
  return segments;
}

export function formatMcpRow(servers: readonly McpFooterServer[] | undefined, width: number): string | undefined {
  return layoutMcpRow(servers, width)?.map((segment) => segment.text).join("");
}

export default function statusFooter(
  pi: ExtensionAPI,
  quotaSource: QuotaSource = new ProviderQuotaCoordinator(),
  copy: (text: string) => Promise<void> = copyToClipboard,
  stylePath: string = join(getAgentDir(), "extensions", "status-footer", "config.json"),
): void {
  let activeContext: ExtensionContext | undefined;
  const lastRefreshByProvider = new Map<string, number>;
  let mcpServers: readonly McpFooterServer[] | undefined;
  let mcpStyle: McpFooterStyle = DEFAULT_MCP_FOOTER_STYLE;
  let requestRender: (() => void) | undefined;
  let unsubscribeMcp: (() => void) | undefined;
  const subscribeMcp = () => {
    unsubscribeMcp ??= pi.events.on(MCP_STATUS_EVENT, (snapshot) => {
      mcpServers = normalizeMcpStatus(snapshot);
      requestRender?.();
    });
  };
  // Subscribe at load time, before session_start: the adapter may publish first.
  subscribeMcp();

  pi.on("session_start", (_event, ctx) => {
    activeContext = ctx;
    const loaded = loadMcpFooterStyle(stylePath);
    mcpStyle = loaded.style;
    if (loaded.warning) ctx.ui.notify(loaded.warning, "warning");
    void quotaSource.refresh?.(ctx);
    if (ctx.mode !== "tui") return;
    subscribeMcp();
    ctx.ui.setFooter((tui, theme, footerData) => {
      const refresh = () => tui.requestRender();
      requestRender = refresh;
      const unsubscribeBranch = footerData.onBranchChange(refresh);
      const footer = new StatusFooter(ctx, theme, footerData, quotaSource, () => mcpServers, () => mcpStyle);
      let disposed = false;
      return Object.assign(footer, {
        dispose: () => {
          if (disposed) return;
          disposed = true;
          unsubscribeBranch();
          if (requestRender === refresh) requestRender = undefined;
        },
      });
    });
  });

  pi.registerCommand("quota-debug", {
    description: "Review all raw quota responses locally; specify a provider for a structural summary",
    handler: async (args, ctx) => {
      const shorthand = args.trim() === "";
      const parts = shorthand ? [] : args.trim().split(/\s+/);
      const providerId = shorthand ? "all" : parts[0] ?? "";
      const raw = shorthand || parts[1] === "--raw";
      if (!shorthand && (!["zai", "opencode-go", "openai-codex", "all"].includes(providerId) || parts.length > (raw ? 2 : 1))) {
        ctx.ui.notify("Usage: /quota-debug [zai|opencode-go|openai-codex|all] [--raw] (no args: all raw)", "warning");
        return;
      }
      if (raw && ctx.mode !== "tui") {
        ctx.ui.notify("Raw quota responses require the local terminal editor.", "warning");
        return;
      }
      if (!quotaSource.diagnose) {
        ctx.ui.notify("Quota diagnostics are unavailable.", "warning");
        return;
      }
      await ctx.waitForIdle();
      try {
        const responses: RawQuotaResponse[] = [];
        const snapshots = await quotaSource.diagnose(ctx, providerId, raw ? (response) => responses.push(response) : undefined);
        if (!raw || responses.length === 0) {
          ctx.ui.notify(formatQuotaDebugReport(snapshots), "info");
          return;
        }
        const reviewed = await ctx.ui.editor(
          "Raw quota HTTP response (may contain private data); edit before sharing, submit to choose copy, cancel to discard",
          formatRawQuotaResponses(responses),
        );
        if (!reviewed) return;
        const choice = await ctx.ui.select("Copy reviewed quota response to clipboard? It may still contain private data.", ["Discard", "Copy reviewed text"]);
        if (choice !== "Copy reviewed text") return;
        await copy(reviewed);
        ctx.ui.notify("Copied reviewed quota response (sensitive; clipboard managers may retain it).", "warning");
      } catch {
        ctx.ui.notify("Quota diagnostic refresh or review failed.", "error");
      }
    },
  });

  pi.on("message_end", (event) => {
    if (event.message.role !== "assistant") return;
    const provider = event.message.provider;
    const cost = event.message.usage?.cost.total ?? 0;
    quotaSource.observeCost?.(provider, cost);
    const now = Date.now();
    if (activeContext && provider && now - (lastRefreshByProvider.get(provider) ?? 0) >= QUOTA_REFRESH_DEBOUNCE_MS) {
      lastRefreshByProvider.set(provider, now);
      void quotaSource.refresh?.(activeContext, provider);
    }
  });

  pi.on("session_shutdown", async () => {
    unsubscribeMcp?.();
    unsubscribeMcp = undefined;
    mcpServers = undefined;
    requestRender = undefined;
    activeContext?.ui.setFooter(undefined);
    activeContext = undefined;
    await quotaSource.flush?.();
  });
}

class StatusFooter implements Component {
  private readonly context: ExtensionContext;
  private readonly theme: ExtensionContext["ui"]["theme"];
  private readonly footerData: ReadonlyFooterDataProvider;
  private readonly quotaSource: QuotaSource;
  private readonly mcpServers: () => readonly McpFooterServer[] | undefined;
  private readonly mcpStyle: () => McpFooterStyle;
  private historyCache?: {
    manager: ExtensionContext["sessionManager"];
    leaf: string | null;
    model: ExtensionContext["model"];
    capacity: number | undefined;
    contextText: string;
    costText: string;
  };

  constructor(
    context: ExtensionContext,
    theme: ExtensionContext["ui"]["theme"],
    footerData: ReadonlyFooterDataProvider,
    quotaSource: QuotaSource,
    mcpServers: () => readonly McpFooterServer[] | undefined,
    mcpStyle: () => McpFooterStyle = () => DEFAULT_MCP_FOOTER_STYLE,
  ) {
    this.context = context;
    this.theme = theme;
    this.footerData = footerData;
    this.quotaSource = quotaSource;
    this.mcpServers = mcpServers;
    this.mcpStyle = mcpStyle;
  }

  invalidate(): void {}

  render(width: number): string[] {
    return perf().span("footer.render", () => this.renderMeasured(width));
  }

  private renderMeasured(width: number): string[] {
    const model = this.context.model;
    const thinking = model?.reasoning ? (this.context.thinkingLevel ?? "off") : undefined;
    const modelText = model ? `${model.id}${thinking ? ` • ${thinking}` : ""}` : "no-model";
    const { contextText, costText } = this.historyText();
    const sessionName = this.context.sessionManager.getSessionName() ?? "";
    const providerId = model?.provider ?? "unknown";
    const providerText = PROVIDER_LABELS[providerId] ?? providerId;
    const cwd = formatCwd(this.context.cwd);
    const branch = this.footerData.getGitBranch();
    const location = branch ? `${cwd} (${branch})` : cwd;
    const quotaText = formatQuota(this.quotaSource.snapshot(providerId));
    const firstColumnWidth = Math.max(visibleWidth(modelText), visibleWidth(`${providerText} • ${costText}`));
    const rowOne = layoutStatusRow([modelText, contextText, sessionName], width, STATUS_COLUMN_WIDTHS, ["left", "left", "right"], [true, false], [firstColumnWidth]);
    const rowTwo = layoutStatusRow([`${providerText} • ${costText}`, quotaText, location], width, STATUS_COLUMN_WIDTHS, ["left", "left", "right"], [true, false], [firstColumnWidth]);
    const rows = [this.theme.fg("dim", rowOne), this.theme.fg("dim", rowTwo)];
    const mcpSegments = perf().span("footer.mcp-row", () => layoutMcpRow(this.mcpServers(), width));
    if (mcpSegments !== undefined) {
      const style = this.mcpStyle();
      rows.push(mcpSegments
        .map((segment) => this.theme.fg(style[segment.tone], segment.text))
        .join(""));
    }
    return rows;
  }

  private historyText(): { contextText: string; costText: string } {
    const manager = this.context.sessionManager;
    // Check persisted state at render time, not message_end: Pi saves assistant
    // entries after extension callbacks. Append-only entries and compactions
    // advance the leaf; tree navigation changes it too. A new footer on session
    // start/reload begins with an empty cache. Do not cache partial test/SDK
    // contexts that cannot supply the revision key.
    const canCache = typeof manager.getLeafId === "function";
    const leaf = canCache ? manager.getLeafId() : null;
    const model = this.context.model;
    const capacity = model?.contextWindow;
    const cached = this.historyCache;
    if (canCache && cached && cached.manager === manager && cached.leaf === leaf
      && cached.model === model && cached.capacity === capacity) return cached;

    const recorder = perf();
    const contextText = formatContextUsage(recorder.span("footer.context-usage", () => this.context.getContextUsage()));
    const costText = formatCost(recorder.span("footer.cost", () => {
      const entries = manager.getEntries();
      recorder.gauge("footer.session-entries", entries.length);
      return collectCost(entries);
    }));
    this.historyCache = { manager, leaf, model, capacity, contextText, costText };
    return this.historyCache;
  }
}

// Preserve the full response body while escaping terminal control characters.
export function formatRawQuotaResponses(responses: readonly RawQuotaResponse[]): string {
  return responses.map(({ providerId, status, body }) =>
    `${providerId} HTTP ${status}\n${body.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`)}`
  ).join("\n\n");
}

export function formatQuotaDebugReport(snapshots: readonly ProviderQuotaSnapshot[]): string {
  return snapshots.map((snapshot) =>
    `${snapshot.providerId}: ${snapshot.state}${snapshot.reason ? ` (${snapshot.reason})` : ""}\n${snapshot.diagnostic ?? "No response structure available."}`
  ).join("\n\n");
}

export function formatQuota(snapshot: ProviderQuotaSnapshot | undefined, now = Date.now()): string {
  if (!snapshot || snapshot.state !== "fresh" || snapshot.windows.length === 0) {
    return snapshot?.reason ? `quota unavailable (${snapshot.reason})` : "quota unavailable";
  }
  return snapshot.windows.map((window) => {
    const percentage = window.usedPercent === undefined ? "?" : `${Math.round(window.usedPercent)}%`;
    const reset = window.resetAt === undefined ? "" : ` (${formatRemaining(window.resetAt - now)})`;
    return `${window.label} ${percentage}${reset}`;
  }).join(" · ");
}

export type ColumnAlignment = "left" | "center" | "right";

export function layoutStatusRow(
  columns: readonly string[],
  width: number,
  weights: readonly number[],
  alignments: readonly ColumnAlignment[] = [],
  separatorsAfter: readonly boolean[] = columns.slice(0, -1).map(() => true),
  minimumWidths: readonly number[] = [],
): string {
  const separator = " │ ";
  const spacer = "   ";
  const separatorCount = separatorsAfter.filter(Boolean).length;
  const available = Math.max(0, width - separator.length * separatorCount - spacer.length * (columns.length - 1 - separatorCount));
  const naturalWidths = columns.slice(0, -1).map((column, index) => Math.max(visibleWidth(column), minimumWidths[index] ?? 0));
  const naturalTotal = naturalWidths.reduce((sum, value) => sum + value, 0);
  const minimumLastWidth = columns.length > 0 ? visibleWidth(columns[columns.length - 1] ?? "") : 0;
  const fitsNaturally = naturalTotal + minimumLastWidth <= available;
  const widths = fitsNaturally
    ? [...naturalWidths, Math.max(minimumLastWidth, available - naturalTotal)]
    : weights.map((weight, index) => index === weights.length - 1
      ? Math.max(0, available - weights.slice(0, -1).reduce((sum, part) => sum + Math.floor(available * part), 0))
      : Math.floor(available * weight));
  const rendered = columns.map((column, index) => {
    const cellWidth = widths[index] ?? 0;
    const text = truncateToWidth(column, cellWidth, "…");
    const padding = Math.max(0, cellWidth - visibleWidth(text));
    const alignment = alignments[index] ?? "left";
    if (alignment === "right") return " ".repeat(padding) + text;
    if (alignment === "center") {
      const left = Math.floor(padding / 2);
      return " ".repeat(left) + text + " ".repeat(padding - left);
    }
    return text + " ".repeat(padding);
  });
  return rendered.map((value, index) => index === rendered.length - 1
    ? value
    : value + (separatorsAfter[index] ? separator : spacer)).join("");
}

function collectCost(entries: readonly unknown[]): CostTotals {
  let total = 0;
  for (const entry of entries) {
    const record = asRecord(entry);
    const message = record?.type === "message" ? asRecord(record.message) : record;
    const usage = message ? asRecord(message.usage) : record?.usage ? asRecord(record.usage) : undefined;
    const cost = usage ? asRecord(usage.cost) : undefined;
    if (typeof cost?.total === "number" && Number.isFinite(cost.total)) total += cost.total;
  }
  return { total };
}

function formatCost(cost: CostTotals): string {
  return cost.total > 0 ? `$${cost.total.toFixed(3)}` : "—";
}

export function formatContextUsage(usage: ReturnType<ExtensionContext["getContextUsage"]>): string {
  // Use Pi's occupancy estimate directly, never cumulative usage or a rounded percentage.
  const tokens = usage?.tokens;
  const used = typeof tokens === "number" && Number.isFinite(tokens) && tokens >= 0
    ? formatTokens(tokens, 1) : "?";
  const window = usage?.contextWindow;
  const capacity = typeof window === "number" && Number.isFinite(window) && window >= 0
    ? formatTokens(window) : "?";
  const percent = usage?.percent;
  const percentage = typeof percent === "number" && Number.isFinite(percent) && percent >= 0
    ? percent.toFixed(1) : "?";
  return `${used} / ${capacity} (${percentage}%)`;
}

function formatTokens(value: number, fractionDigits = 0): string {
  const count = Math.max(0, Math.round(value));
  if (count < 1000) return String(count);
  if (count < 1000000) return `${(count / 1000).toFixed(fractionDigits)}K`;
  return `${(count / 1000000).toFixed(1)}M`;
}

function formatRemaining(milliseconds: number): string {
  const minutes = Math.max(0, Math.ceil(milliseconds / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  return days > 0 ? `${days}d ${hours % 24}h` : `${hours}h`;
}

function formatCwd(cwd: string): string {
  const home = process.env.HOME;
  return home && (cwd === home || cwd.startsWith(`${home}/`)) ? `~${cwd.slice(home.length)}` : cwd;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}
