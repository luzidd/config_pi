import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getAgentDir, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { perf } from "./perf-monitor.ts";

export interface ProviderQuotaWindow {
  label: string;
  usedPercent?: number;
  resetAt?: number;
}

export interface ProviderQuotaSnapshot {
  providerId: string;
  state: "fresh" | "unavailable" | "unauthorized" | "error";
  windows: ProviderQuotaWindow[];
  reason?: string;
  diagnostic?: string;
}

export interface ObservedCost {
  provider: string;
  recordedAt: number;
  costUsd: number;
}

export interface QuotaRefreshContext {
  context: ExtensionContext;
  observedCosts: readonly ObservedCost[];
}

export interface RawQuotaResponse {
  providerId: string;
  status: number;
  body: string;
}

export type CaptureQuotaResponse = (response: RawQuotaResponse) => void;

export interface QuotaProviderAdapter {
  readonly providerId: string;
  refresh(context: QuotaRefreshContext, signal: AbortSignal, diagnostic?: boolean, capture?: CaptureQuotaResponse): Promise<ProviderQuotaSnapshot>;
}

export interface QuotaSource {
  snapshot(providerId: string): ProviderQuotaSnapshot | undefined;
  observeCost?(provider: string, costUsd: number): void;
  refresh?(context: ExtensionContext, providerId?: string): Promise<void>;
  diagnose?(context: ExtensionContext, providerId: string, capture?: CaptureQuotaResponse): Promise<ProviderQuotaSnapshot[]>;
  flush?(): Promise<void>;
}

const CACHE_TTL_MS = 5 * 60_000;
const COST_HISTORY_MS = 31 * 24 * 60 * 60_000;
const MAX_COSTS = 10_000;

interface CachedSnapshot { snapshot: ProviderQuotaSnapshot; fetchedAt: number }
interface CachedCost extends ObservedCost { id: string }
interface CacheState { version: 1; snapshots: CachedSnapshot[]; observedCosts: CachedCost[] }

export class ProviderQuotaCoordinator implements QuotaSource {
  private readonly adapters: readonly QuotaProviderAdapter[];
  private readonly cacheFile: string | null;
  private readonly snapshots = new Map<string, ProviderQuotaSnapshot>();
  private readonly lastGood = new Map<string, CachedSnapshot>();
  private readonly observedCosts: CachedCost[] = [];
  private readonly inFlight = new Map<string, Promise<void>>();
  private loadPromise?: Promise<void>;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    adapters: readonly QuotaProviderAdapter[] = [new OpenCodeGoQuotaAdapter(), new OpenAICodexQuotaAdapter(), new ZaiQuotaAdapter()],
    cacheFile: string | null = join(getAgentDir(), "extensions", "status-quota", "cache.json"),
  ) {
    this.adapters = adapters;
    this.cacheFile = cacheFile;
  }

  snapshot(providerId: string): ProviderQuotaSnapshot | undefined {
    const cached = this.lastGood.get(providerId);
    if (cached) {
      if (this.snapshots.get(providerId)?.state === "unauthorized") return this.snapshots.get(providerId);
      if (Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached.snapshot;
      return this.snapshots.get(providerId)?.state === "fresh" ? undefined : this.snapshots.get(providerId);
    }
    return this.snapshots.get(providerId);
  }

  observeCost(provider: string, costUsd: number): void {
    if (provider !== "opencode-go" || !Number.isFinite(costUsd) || costUsd <= 0) return;
    this.observedCosts.push({ id: randomUUID(), provider, costUsd, recordedAt: Date.now() });
    pruneCosts(this.observedCosts);
    this.queueWrite();
  }

  async refresh(context: ExtensionContext, providerId?: string): Promise<void> {
    await this.load();
    const selected = this.adapters.filter((adapter) => !providerId || adapter.providerId === providerId);
    await Promise.all(selected.map((adapter) => {
      const running = this.inFlight.get(adapter.providerId);
      if (running) return running;
      const task = (async () => {
        let snapshot: ProviderQuotaSnapshot;
        try {
          snapshot = await perf().spanAsync(`quota.fetch.${adapter.providerId}`, () => adapter.refresh({ context, observedCosts: this.observedCosts }, AbortSignal.timeout(5_000)));
        } catch {
          snapshot = unavailable(adapter.providerId, "quota refresh failed", "error");
        }
        this.snapshots.set(adapter.providerId, snapshot);
        if (snapshot.state === "fresh") {
          this.lastGood.set(adapter.providerId, { snapshot, fetchedAt: Date.now() });
          this.queueWrite();
        }
      })();
      this.inFlight.set(adapter.providerId, task);
      void task.finally(() => this.inFlight.delete(adapter.providerId));
      return task;
    }));
  }

  async flush(): Promise<void> {
    await this.writeQueue;
  }

  private load(): Promise<void> {
    if (!this.loadPromise) this.loadPromise = (async () => {
      if (!this.cacheFile) return;
      const state = await readCache(this.cacheFile);
      const providers = new Set(this.adapters.map((adapter) => adapter.providerId));
      for (const item of state.snapshots) {
        if (providers.has(item.snapshot.providerId)) this.lastGood.set(item.snapshot.providerId, item);
      }
      const seen = new Set(this.observedCosts.map((cost) => cost.id));
      for (const cost of state.observedCosts) if (!seen.has(cost.id)) this.observedCosts.push(cost);
      pruneCosts(this.observedCosts);
    })();
    return this.loadPromise;
  }

  private queueWrite(): void {
    if (!this.cacheFile) return;
    perf().count("quota.write-queued");
    this.writeQueue = this.writeQueue.then(async () => {
      await this.load();
      await perf().spanAsync("quota.write", () => persistCache(this.cacheFile!, this.lastGood, this.observedCosts));
    }).catch(() => undefined); // Cache I/O must never interrupt quota display.
  }

  async diagnose(context: ExtensionContext, providerId: string, capture?: CaptureQuotaResponse): Promise<ProviderQuotaSnapshot[]> {
    const signal = AbortSignal.timeout(5_000);
    const refreshContext: QuotaRefreshContext = { context, observedCosts: this.observedCosts };
    const selected = this.adapters.filter((adapter) => providerId === "all" || adapter.providerId === providerId);
    return Promise.all(selected.map(async (adapter) => {
      try {
        return await adapter.refresh(refreshContext, signal, true, capture);
      } catch {
        return unavailable(adapter.providerId, "quota diagnostic refresh failed", "error");
      }
    }));
  }
}

function pruneCosts(costs: CachedCost[]): void {
  const cutoff = Date.now() - COST_HISTORY_MS;
  for (let index = costs.length - 1; index >= 0; index--) {
    if (costs[index]!.recordedAt < cutoff) costs.splice(index, 1);
  }
  if (costs.length > MAX_COSTS) costs.splice(0, costs.length - MAX_COSTS);
}

async function readCache(path: string): Promise<CacheState> {
  const empty: CacheState = { version: 1, snapshots: [], observedCosts: [] };
  let payload: unknown;
  try {
    payload = JSON.parse(await readFile(path, "utf8"));
  } catch {
    return empty;
  }
  const data = record(payload);
  if (data?.version !== 1) return empty;
  const now = Date.now();
  if (Array.isArray(data.snapshots)) {
    for (const value of data.snapshots) {
      const entry = record(value);
      const item = record(entry?.snapshot);
      if (!item || typeof item.providerId !== "string" || !/^[a-z0-9-]{1,80}$/.test(item.providerId) || item.state !== "fresh" || !Array.isArray(item.windows)) continue;
      const fetchedAt = number(entry?.fetchedAt);
      if (fetchedAt === undefined || fetchedAt > now || now - fetchedAt >= CACHE_TTL_MS) continue;
      const windows: ProviderQuotaWindow[] = [];
      for (const value of item.windows.slice(0, 20)) {
        const window = record(value);
        if (typeof window?.label !== "string" || window.label.length > 60 || /[\x00-\x1f\x7f]/.test(window.label)) continue;
        const usedPercent = number(window.usedPercent);
        const resetAt = number(window.resetAt);
        windows.push({ label: window.label, ...(usedPercent === undefined ? {} : { usedPercent }), ...(resetAt === undefined ? {} : { resetAt }) });
      }
      if (windows.length > 0) empty.snapshots.push({ snapshot: { providerId: item.providerId as string, state: "fresh", windows }, fetchedAt });
    }
  }
  if (Array.isArray(data.observedCosts)) {
    for (const value of data.observedCosts.slice(-MAX_COSTS)) {
      const cost = record(value);
      if (typeof cost?.id !== "string" || cost.id.length > 64 || cost.provider !== "opencode-go") continue;
      const costUsd = number(cost.costUsd);
      const recordedAt = number(cost.recordedAt);
      if (costUsd === undefined || costUsd <= 0 || recordedAt === undefined || recordedAt > now || now - recordedAt >= COST_HISTORY_MS) continue;
      empty.observedCosts.push({ id: cost.id, provider: "opencode-go", costUsd, recordedAt });
    }
  }
  return empty;
}

async function persistCache(
  path: string,
  snapshots: ReadonlyMap<string, CachedSnapshot>,
  costs: readonly CachedCost[],
): Promise<void> {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const lock = `${path}.lock`;
  const started = Date.now();
  while (true) {
    try {
      await mkdir(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() - started > 5_000) throw new Error("quota cache lock timed out");
      try {
        if (Date.now() - (await stat(lock)).mtimeMs > 30_000) await rm(lock, { recursive: true });
      } catch { /* Another writer may have released the lock. */ }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  try {
    const disk = await readCache(path);
    const merged = new Map(disk.snapshots.map((item) => [item.snapshot.providerId, item]));
    for (const [providerId, item] of snapshots) {
      if (Date.now() - item.fetchedAt >= CACHE_TTL_MS) continue;
      if (!merged.has(providerId) || merged.get(providerId)!.fetchedAt <= item.fetchedAt) merged.set(providerId, item);
    }
    const uniqueCosts = new Map(disk.observedCosts.map((cost) => [cost.id, cost]));
    for (const cost of costs) uniqueCosts.set(cost.id, cost);
    const allCosts = [...uniqueCosts.values()].sort((a, b) => a.recordedAt - b.recordedAt);
    pruneCosts(allCosts);
    const safe: CacheState = {
      version: 1,
      snapshots: [...merged.values()].map(({ snapshot, fetchedAt }) => ({
        fetchedAt,
        snapshot: { providerId: snapshot.providerId, state: "fresh", windows: snapshot.windows.map(({ label, usedPercent, resetAt }) => ({ label, usedPercent, resetAt })) },
      })),
      observedCosts: allCosts,
    };
    const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(safe), { mode: 0o600, flag: "wx" });
      await rename(temporary, path);
    } finally {
      await rm(temporary, { force: true });
    }
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

const OPENCODE_LIMITS = [
  { label: "5h", durationMs: 5 * 60 * 60 * 1000, limitUsd: 12 },
  { label: "7d", durationMs: 7 * 24 * 60 * 60 * 1000, limitUsd: 30 },
  { label: "mo", durationMs: 30 * 24 * 60 * 60 * 1000, limitUsd: 60 },
] as const;

export class OpenCodeGoQuotaAdapter implements QuotaProviderAdapter {
  readonly providerId = "opencode-go";

  async refresh(context: QuotaRefreshContext, signal: AbortSignal, diagnostic = false, capture?: CaptureQuotaResponse): Promise<ProviderQuotaSnapshot> {
    const token = await context.context.modelRegistry.getApiKeyForProvider(this.providerId);
    if (token) {
      try {
        const response = await fetch("https://opencode.ai/zen/go/v1/usage", {
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "user-agent": "Pi-Statusline/1.0" },
          signal,
        });
        await captureRawQuotaResponse(this.providerId, response, capture);
        if (response.status === 401 || response.status === 403) {
          discardResponseBody(response);
          return unavailable(this.providerId, "quota credentials rejected", "unauthorized");
        }
        if (!response.ok) {
          discardResponseBody(response);
          return unavailable(this.providerId, `quota HTTP ${response.status}`);
        }
        const payload: unknown = await response.json();
        const snapshot = parseOpenCodeUsage(payload);
        return diagnostic ? { ...snapshot, diagnostic: describeQuotaResponse(this.providerId, payload) } : snapshot;
      } catch {
        return unavailable(this.providerId, "quota refresh failed");
      }
    }

    const observed = context.observedCosts.filter((record) => record.provider === this.providerId);
    if (observed.length === 0) return unavailable(this.providerId, "quota credentials unavailable", "unauthorized");
    const now = Date.now();
    const windows = OPENCODE_LIMITS.map((limit) => {
      const records = observed.filter((record) => record.recordedAt >= now - limit.durationMs);
      const used = records.reduce((sum, record) => sum + record.costUsd, 0);
      const oldest = records.reduce<number | undefined>((value, record) => value === undefined ? record.recordedAt : Math.min(value, record.recordedAt), undefined);
      return { label: `${limit.label} local`, usedPercent: Math.min(100, (used / limit.limitUsd) * 100), ...(oldest === undefined ? {} : { resetAt: oldest + limit.durationMs }) };
    });
    return { providerId: this.providerId, state: "fresh", windows, reason: "local observed spend only; other usage not included" };
  }
}

export function parseOpenCodeUsage(payload: unknown): ProviderQuotaSnapshot {
  const usage = record(record(payload)?.usage);
  if (!usage) return unavailable("opencode-go", "usage response missing usage object");
  const windows = [
    parseOpenCodeWindow("5h", usage.rolling),
    parseOpenCodeWindow("7d", usage.weekly),
    parseOpenCodeWindow("mo", usage.monthly),
  ].filter((window): window is ProviderQuotaWindow => window !== undefined);
  return windows.length > 0 ? { providerId: "opencode-go", state: "fresh", windows } : unavailable("opencode-go", "usage response had no usable windows");
}

function parseOpenCodeWindow(label: string, value: unknown): ProviderQuotaWindow | undefined {
  const window = record(value);
  const percent = number(window?.percent);
  if (percent === undefined) return undefined;
  const resetsAt = typeof window?.resetsAt === "string" ? Date.parse(window.resetsAt) : undefined;
  return { label, usedPercent: percent, ...(resetsAt !== undefined && Number.isFinite(resetsAt) ? { resetAt: resetsAt } : {}) };
}
export class OpenAICodexQuotaAdapter implements QuotaProviderAdapter {
  readonly providerId = "openai-codex";
  async refresh(context: QuotaRefreshContext, signal: AbortSignal, diagnostic = false, capture?: CaptureQuotaResponse): Promise<ProviderQuotaSnapshot> {
    const token = await context.context.modelRegistry.getApiKeyForProvider(this.providerId);
    if (!token) return unavailable(this.providerId, "quota credentials unavailable", "unauthorized");
    try {
      const accountId = codexAccountId(token);
      const response = await fetch("https://chatgpt.com/backend-api/wham/usage", {
        headers: { authorization: `Bearer ${token}`, ...(accountId ? { "chatgpt-account-id": accountId } : {}), "content-type": "application/json", "user-agent": "Pi-Statusline/1.0" },
        signal,
      });
      await captureRawQuotaResponse(this.providerId, response, capture);
      if (response.status === 401 || response.status === 403) return unavailable(this.providerId, "quota credentials rejected", "unauthorized");
      if (!response.ok) return unavailable(this.providerId, "quota refresh failed");
      const payload: unknown = await response.json();
      const snapshot = parseCodexUsage(payload);
      return diagnostic ? { ...snapshot, diagnostic: describeQuotaResponse(this.providerId, payload) } : snapshot;
    } catch {
      return unavailable(this.providerId, "quota refresh failed");
    }
  }
}

function codexAccountId(token: string): string | undefined {
  try {
    const payload: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    const accountId = record(record(payload)?.["https://api.openai.com/auth"])?.chatgpt_account_id;
    return typeof accountId === "string" && accountId !== "" ? accountId : undefined;
  } catch {
    return undefined;
  }
}

export class ZaiQuotaAdapter implements QuotaProviderAdapter {
  readonly providerId = "zai";

  async refresh(context: QuotaRefreshContext, signal: AbortSignal, diagnostic = false, capture?: CaptureQuotaResponse): Promise<ProviderQuotaSnapshot> {
    const token = await context.context.modelRegistry.getApiKeyForProvider(this.providerId);
    if (!token) return unavailable(this.providerId, "quota credentials unavailable", "unauthorized");
    try {
      const response = await fetch("https://api.z.ai/api/monitor/usage/quota/limit", {
        headers: { authorization: token, "content-type": "application/json", "user-agent": "Pi-Statusline/1.0" },
        signal,
      });
      await captureRawQuotaResponse(this.providerId, response, capture);
      if (response.status === 401 || response.status === 403) {
        discardResponseBody(response);
        return unavailable(this.providerId, "quota credentials rejected", "unauthorized");
      }
      if (!response.ok) {
        discardResponseBody(response);
        return unavailable(this.providerId, `quota HTTP ${response.status}`);
      }
      try {
        const payload: unknown = await response.json();
        const snapshot = parseZaiUsage(payload);
        return diagnostic ? { ...snapshot, diagnostic: describeQuotaResponse(this.providerId, payload) } : snapshot;
      } catch {
        return unavailable(this.providerId, "invalid JSON response");
      }
    } catch {
      return unavailable(this.providerId, "network error");
    }
  }
}

// Release unread error bodies so the connection is not held until GC.
function discardResponseBody(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

async function captureRawQuotaResponse(providerId: string, response: Response, capture?: CaptureQuotaResponse): Promise<void> {
  if (!capture) return;
  try {
    capture({ providerId, status: response.status, body: await response.clone().text() });
  } catch {
    // A failed diagnostic body read must not affect the normal quota result.
  }
}

const ZAI_DIAGNOSTIC_FIELDS = ["type", "usage", "currentValue", "percentage", "remaining", "nextResetTime", "unit", "number"] as const;

// Report shape only. Never include payload values, unknown keys, headers, or credentials.
export function describeQuotaResponse(providerId: string, payload: unknown): string {
  const root = record(payload);
  if (providerId === "zai") {
    const data = record(root?.data);
    const limits = data?.limits;
    const success = root?.success === true ? "true" : root?.success === false ? "false" : "other/missing";
    const lines = [
      `success=${success}`,
      `data=${fieldType(root, "data")}; data.limits=${fieldType(data, "limits")}${Array.isArray(limits) ? ` (${limits.length} ${limits.length === 1 ? "entry" : "entries"})` : ""}`,
    ];
    if (Array.isArray(limits)) {
      for (const [index, value] of limits.slice(0, 5).entries()) {
        const item = record(value);
        const type = item?.type === "TOKENS_LIMIT" || item?.type === "TIME_LIMIT" || item?.type === "CREDIT_LIMIT" ? item.type : "other/missing";
        lines.push(`entry[${index}]: type=${type}; parserAccepted=${parseZaiWindow(value) !== undefined}`);
        lines.push(`  fields: ${fieldTypes(item, ZAI_DIAGNOSTIC_FIELDS)}`);
      }
    }
    return lines.join("\n");
  }
  if (providerId === "opencode-go") {
    const usage = record(root?.usage);
    const lines = [`usage=${fieldType(root, "usage")}`];
    for (const key of ["rolling", "weekly", "monthly"] as const) {
      const item = record(usage?.[key]);
      lines.push(`${key}=${fieldType(usage, key)}; parserAccepted=${parseOpenCodeWindow(key, usage?.[key]) !== undefined}; fields: ${fieldTypes(item, ["percent", "resetsAt"])}`);
    }
    return lines.join("\n");
  }
  if (providerId === "openai-codex") {
    const rateLimit = record(root?.rate_limit);
    const lines = [`rate_limit=${fieldType(root, "rate_limit")}; additional_rate_limits=${fieldType(root, "additional_rate_limits")}`];
    for (const key of ["primary_window", "secondary_window"] as const) {
      const item = record(rateLimit?.[key]);
      lines.push(`${key}=${fieldType(rateLimit, key)}; parserAccepted=${parseCodexWindow(item) !== undefined}; fields: ${fieldTypes(item, ["used_percent", "limit_window_seconds", "reset_at", "reset_after_seconds"])}`);
    }
    return lines.join("\n");
  }
  return "Unsupported quota provider.";
}

function fieldTypes(item: Record<string, unknown> | undefined, fields: readonly string[]): string {
  return fields.map((field) => `${field}=${fieldType(item, field)}`).join(", ");
}

function fieldType(item: Record<string, unknown> | undefined, field: string): string {
  if (!item || !Object.hasOwn(item, field)) return "missing";
  const value = item[field];
  return value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
}

export function parseCodexUsage(payload: unknown): ProviderQuotaSnapshot {
  const root = record(payload);
  const rateLimit = record(root?.rate_limit);
  const windows = [parseCodexWindow(record(rateLimit?.primary_window)), parseCodexWindow(record(rateLimit?.secondary_window))]
    .filter((window): window is ProviderQuotaWindow => window !== undefined);
  return windows.length > 0 ? { providerId: "openai-codex", state: "fresh", windows } : unavailable("openai-codex", "quota response had no usable windows");
}

export function parseZaiUsage(payload: unknown): ProviderQuotaSnapshot {
  const root = record(payload);
  const data = record(root?.data);
  const limits = Array.isArray(data?.limits) ? data.limits : [];
  const windows = limits.map(parseZaiWindow).filter((window): window is ProviderQuotaWindow => window !== undefined);
  if (windows.length > 0) return { providerId: "zai", state: "fresh", windows };
  if (root?.success === false) {
    const code = zaiNumber(root.code);
    return unavailable("zai", code === undefined ? "API rejected request" : `API code ${code}`);
  }
  return unavailable("zai", !Array.isArray(data?.limits) ? "response missing limits" : "no recognized quota windows");
}

function parseCodexWindow(value: Record<string, unknown> | undefined): ProviderQuotaWindow | undefined {
  if (!value) return undefined;
  const usedPercent = number(value.used_percent);
  const duration = number(value.limit_window_seconds);
  const resetAt = number(value.reset_at);
  const resetAfter = number(value.reset_after_seconds);
  if (usedPercent === undefined && resetAt === undefined && resetAfter === undefined) return undefined;
  return {
    label: duration === undefined ? "quota" : durationLabel(duration),
    ...(usedPercent === undefined ? {} : { usedPercent }),
    ...(resetAt !== undefined ? { resetAt: resetAt < 1_000_000_000_000 ? resetAt * 1000 : resetAt } : resetAfter === undefined ? {} : { resetAt: Date.now() + resetAfter * 1000 }),
  };
}

function parseZaiWindow(value: unknown): ProviderQuotaWindow | undefined {
  const item = record(value);
  if (!item || (item.type !== "TOKENS_LIMIT" && item.type !== "TIME_LIMIT" && item.type !== "CREDIT_LIMIT")) return undefined;
  const percentage = zaiNumber(item.percentage);
  const current = zaiNumber(item.currentValue);
  const limit = zaiNumber(item.usage);
  const usedPercent = percentage ?? (current !== undefined && limit && limit > 0 ? (current / limit) * 100 : undefined);
  if (usedPercent === undefined) return undefined;
  const unit = zaiNumber(item.unit);
  const count = Math.max(1, Math.trunc(zaiNumber(item.number) ?? 1));
  const label = unit === 6 ? "wk" : unit === 5 ? "mo" : unit === 4 ? `${count}d` : unit === 3 ? `${count}h` : "quota";
  const reset = zaiNumber(item.nextResetTime);
  return { label, usedPercent, ...(reset === undefined ? {} : { resetAt: reset < 1_000_000_000_000 ? reset * 1000 : reset }) };
}

function unavailable(providerId: string, reason: string, state: ProviderQuotaSnapshot["state"] = "unavailable"): ProviderQuotaSnapshot {
  return { providerId, state, windows: [], reason };
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function zaiNumber(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function durationLabel(seconds: number): string {
  if (seconds >= 86_400) return `${Math.round(seconds / 86_400)}d`;
  if (seconds >= 3_600) return `${Math.round(seconds / 3_600)}h`;
  return `${Math.round(seconds / 60)}m`;
}

export default function statusQuotaResources(): void {}
