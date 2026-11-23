import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { describeQuotaResponse, OpenAICodexQuotaAdapter, OpenCodeGoQuotaAdapter, parseCodexUsage, parseOpenCodeUsage, parseZaiUsage, ProviderQuotaCoordinator, ZaiQuotaAdapter, type QuotaProviderAdapter, type RawQuotaResponse } from "../contents/extensions/status-quota.ts";

test("normalizes the official OpenCode Go usage response", () => {
  const snapshot = parseOpenCodeUsage({
    usage: {
      rolling: { percent: 45, resetsAt: "2026-09-26T13:38:00Z" },
      weekly: { percent: 18, resetsAt: "2026-10-01T13:00:00Z" },
      monthly: { percent: 9, resetsAt: "2026-10-26T13:00:00Z" },
    },
  });
  assert.equal(snapshot.state, "fresh");
  assert.deepEqual(snapshot.windows.map((window) => window.label), ["5h", "7d", "mo"]);
});

test("sends OpenCode Go usage API key as Bearer and parses the response", async () => {
  const originalFetch = globalThis.fetch;
  let requestUrl = "";
  let authorization: string | null = null;
  globalThis.fetch = async (input, init) => {
    requestUrl = String(input);
    authorization = new Headers(init?.headers).get("authorization");
    return new Response(JSON.stringify({ usage: { rolling: { percent: 80 }, weekly: { percent: 20 } } }), { status: 200 });
  };
  try {
    const snapshot = await new OpenCodeGoQuotaAdapter().refresh({
      context: { modelRegistry: { getApiKeyForProvider: async () => "fixture-go-key" } } as never,
      observedCosts: [],
    }, AbortSignal.timeout(1000));
    assert.equal(requestUrl, "https://opencode.ai/zen/go/v1/usage");
    assert.equal(authorization, "Bearer fixture-go-key");
    assert.equal(snapshot.state, "fresh");
    assert.deepEqual(snapshot.windows.map((window) => window.usedPercent), [80, 20]);
    assert.doesNotMatch(JSON.stringify(snapshot), /fixture-go-key/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("normalizes Codex primary and secondary quota windows", () => {
  const snapshot = parseCodexUsage({
    rate_limit: {
      primary_window: { used_percent: 45, limit_window_seconds: 18_000, reset_after_seconds: 2_280 },
      secondary_window: { used_percent: 18, limit_window_seconds: 604_800, reset_at: 1_900_000_000 },
    },
  });
  assert.equal(snapshot.state, "fresh");
  assert.deepEqual(snapshot.windows.map((window) => window.label), ["5h", "7d"]);
  assert.equal(snapshot.windows[0]?.usedPercent, 45);
});

test("sends Codex usage authentication as Bearer with the account ID", async () => {
  const originalFetch = globalThis.fetch;
  const accountId = "fixture-account";
  const token = `header.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: accountId } })).toString("base64url")}.signature`;
  let headers = new Headers();
  globalThis.fetch = async (_input, init) => {
    headers = new Headers(init?.headers);
    return new Response(JSON.stringify({ rate_limit: { primary_window: { used_percent: 12, limit_window_seconds: 18_000 } } }), { status: 200 });
  };
  try {
    const snapshot = await new OpenAICodexQuotaAdapter().refresh({
      context: { modelRegistry: { getApiKeyForProvider: async () => token } } as never,
      observedCosts: [],
    }, AbortSignal.timeout(1000));
    assert.equal(snapshot.state, "fresh");
    assert.equal(headers.get("authorization"), `Bearer ${token}`);
    assert.equal(headers.get("chatgpt-account-id"), accountId);
    assert.doesNotMatch(JSON.stringify(snapshot), /fixture-account|header\./);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("normalizes z.AI token and request quota windows", () => {
  const snapshot = parseZaiUsage({
    success: true,
    data: { limits: [
      { type: "TOKENS_LIMIT", unit: 3, number: 5, percentage: 45, nextResetTime: 1_900_000_000 },
      { type: "TIME_LIMIT", unit: 6, number: 1, percentage: 18 },
    ] },
  });
  assert.equal(snapshot.state, "fresh");
  assert.deepEqual(snapshot.windows.map((window) => window.label), ["5h", "wk"]);
});

test("parses z.AI CREDIT_LIMIT quota windows from a successful response", () => {
  const payload = { success: true, data: { limits: [
    { type: "CREDIT_LIMIT", unit: 3, number: 5, usage: 200, currentValue: 40, percentage: 20, nextResetTime: 1_900_000_000_000 },
    { type: "CREDIT_LIMIT", unit: 6, number: 1, usage: 100, currentValue: 50, percentage: 50, nextResetTime: 1_900_000_000_000 },
  ] } };
  const snapshot = parseZaiUsage(payload);
  assert.equal(snapshot.state, "fresh");
  assert.deepEqual(snapshot.windows, [
    { label: "5h", usedPercent: 20, resetAt: 1_900_000_000_000 },
    { label: "wk", usedPercent: 50, resetAt: 1_900_000_000_000 },
  ]);
  assert.match(describeQuotaResponse("zai", payload), /entry\[0\]: type=CREDIT_LIMIT; parserAccepted=true/);
});

test("calculates OpenCode Go windows from observed costs", async () => {
  const adapter = new OpenCodeGoQuotaAdapter();
  const now = Date.now();
  const snapshot = await adapter.refresh({
    context: { modelRegistry: { getApiKeyForProvider: async () => undefined } } as never,
    observedCosts: [
      { provider: "opencode-go", recordedAt: now - 30 * 60_000, costUsd: 6 },
      { provider: "opencode-go", recordedAt: now - 2 * 24 * 60 * 60_000, costUsd: 3 },
    ],
  }, AbortSignal.timeout(1000));
  assert.equal(snapshot.state, "fresh");
  assert.deepEqual(snapshot.windows.map((window) => window.label), ["5h local", "7d local", "mo local"]);
  assert.equal(Math.round(snapshot.windows[0]?.usedPercent ?? 0), 50);
  assert.equal(Math.round(snapshot.windows[1]?.usedPercent ?? 0), 30);
  assert.match(snapshot.reason ?? "", /other usage not included/);
});

test("does not imply zero Go usage when a quota request fails or no observations exist", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("limit reached", { status: 429 });
  try {
    const snapshot = await new OpenCodeGoQuotaAdapter().refresh({
      context: { modelRegistry: { getApiKeyForProvider: async () => "fixture-key" } } as never,
      observedCosts: [{ provider: "opencode-go", recordedAt: Date.now(), costUsd: 1 }],
    }, AbortSignal.timeout(1000));
    assert.equal(snapshot.state, "unavailable");
    assert.equal(snapshot.reason, "quota HTTP 429");
    assert.deepEqual(snapshot.windows, []);
  } finally {
    globalThis.fetch = originalFetch;
  }
  const withoutCredentials = await new OpenCodeGoQuotaAdapter().refresh({
    context: { modelRegistry: { getApiKeyForProvider: async () => undefined } } as never,
    observedCosts: [],
  }, AbortSignal.timeout(1000));
  assert.equal(withoutCredentials.state, "unauthorized");
  assert.deepEqual(withoutCredentials.windows, []);
});

test("sends z.AI quota credentials in the provider's expected raw Authorization header", async () => {
  const { ZaiQuotaAdapter } = await import("../contents/extensions/status-quota.ts");
  const originalFetch = globalThis.fetch;
  let authorization: string | null = null;
  globalThis.fetch = async (_input, init) => {
    authorization = new Headers(init?.headers).get("authorization");
    return new Response(JSON.stringify({
      success: true,
      data: { limits: [{ type: "TOKENS_LIMIT", percentage: 12, unit: 6 }] },
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const adapter = new ZaiQuotaAdapter();
    const result = await adapter.refresh({
      context: { modelRegistry: { getApiKeyForProvider: async () => "test-zai-key" } } as never,
      observedCosts: [],
    }, AbortSignal.timeout(1000));
    assert.equal(authorization, "test-zai-key");
    assert.equal(result.state, "fresh");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("reports safe z.AI quota failure diagnostics", async () => {
  const { ZaiQuotaAdapter } = await import("../contents/extensions/status-quota.ts");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("", { status: 429 });
  try {
    const result = await new ZaiQuotaAdapter().refresh({
      context: { modelRegistry: { getApiKeyForProvider: async () => "test-zai-key" } } as never,
      observedCosts: [],
    }, AbortSignal.timeout(1000));
    assert.equal(result.state, "unavailable");
    assert.equal(result.reason, "quota HTTP 429");
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.equal(parseZaiUsage({ success: true, data: { limits: [{ type: "UNKNOWN" }] } }).reason, "no recognized quota windows");
  assert.equal(parseZaiUsage({ success: false, code: 12345 }).reason, "API code 12345");
});


test("diagnoses z.AI quota shape without exposing values or unknown fields", () => {
  const secret = "private-response-marker";
  const limits = [
    { type: "TOKENS_LIMIT", usage: "100", currentValue: "12", percentage: null, remaining: { secret }, unit: 3, number: 5, nextResetTime: "1900000000", unknown: secret },
    { type: `unexpected-${secret}`, usage: 100, currentValue: 12, percentage: 12, unknown: secret },
    { type: "TIME_LIMIT", remaining: 4 },
    {}, {}, { type: "TOKENS_LIMIT", percentage: 50 },
  ];
  const summary = describeQuotaResponse("zai", { success: true, data: { limits }, key: secret });
  assert.match(summary, /success=true/);
  assert.match(summary, /data=object; data\.limits=array \(6 entries\)/);
  assert.match(summary, /entry\[0\]: type=TOKENS_LIMIT; parserAccepted=true/);
  assert.match(summary, /entry\[1\]: type=other\/missing; parserAccepted=false/);
  assert.match(summary, /entry\[2\]: type=TIME_LIMIT; parserAccepted=false/);
  assert.match(summary, /usage=string, currentValue=string, percentage=null, remaining=object/);
  assert.doesNotMatch(summary, /entry\[5\]|unknown|private-response-marker|1900000000/);
  assert.match(describeQuotaResponse("zai", { success: false, data: { limits: "invalid" } }), /success=false\ndata=object; data\.limits=string/);
  assert.match(describeQuotaResponse("zai", { data: {} }), /success=other\/missing\ndata=object; data\.limits=missing/);
});

test("diagnoses OpenCode and Codex windows using only field types", () => {
  const secret = "account-token-in-response";
  const openCode = describeQuotaResponse("opencode-go", { usage: { rolling: { percent: 12, resetsAt: secret }, weekly: {} }, key: secret });
  assert.match(openCode, /rolling=object; parserAccepted=true; fields: percent=number, resetsAt=string/);
  assert.match(openCode, /weekly=object; parserAccepted=false/);
  assert.doesNotMatch(openCode, /account-token-in-response/);
  const codex = describeQuotaResponse("openai-codex", { rate_limit: { primary_window: { used_percent: 12, reset_at: 1900000000 } }, plan_type: secret });
  assert.match(codex, /rate_limit=object; additional_rate_limits=missing/);
  assert.match(codex, /primary_window=object; parserAccepted=true; fields: used_percent=number/);
  assert.match(codex, /secondary_window=missing; parserAccepted=false/);
  assert.doesNotMatch(codex, /account-token-in-response/);
});

test("refresh targets one provider and converts adapter failures into error snapshots", async () => {
  const calls: string[] = [];
  const failing: QuotaProviderAdapter = {
    providerId: "openai-codex",
    refresh: async () => { throw new Error("boom"); },
  };
  const healthy: QuotaProviderAdapter = {
    providerId: "zai",
    refresh: async () => { calls.push("zai"); return { providerId: "zai", state: "fresh", windows: [] }; },
  };
  const coordinator = new ProviderQuotaCoordinator([failing, healthy], null);
  const context = {} as never;
  await coordinator.refresh(context);
  assert.deepEqual(calls, ["zai"]);
  assert.equal(coordinator.snapshot("openai-codex")?.state, "error");
  assert.match(coordinator.snapshot("openai-codex")?.reason ?? "", /quota refresh failed/);
  await coordinator.refresh(context, "zai");
  assert.deepEqual(calls, ["zai", "zai"]);
  await coordinator.refresh(context, "opencode-go");
  assert.deepEqual(calls, ["zai", "zai"]);
});

test("diagnostic refresh targets only requested adapters and never runs until invoked", async () => {
  const calls: string[] = [];
  const adapters = ["zai", "opencode-go", "openai-codex"].map((providerId) => ({
    providerId,
    async refresh(_context: unknown, _signal: AbortSignal, diagnostic = false) {
      calls.push(`${providerId}:${diagnostic}`);
      return { providerId, state: "fresh" as const, windows: [], ...(diagnostic ? { diagnostic: "safe shape" } : {}) };
    },
  }));
  const coordinator = new ProviderQuotaCoordinator(adapters, null);
  const context = {} as never;
  assert.deepEqual(calls, []);
  assert.deepEqual((await coordinator.diagnose(context, "zai")).map((value) => value.providerId), ["zai"]);
  assert.deepEqual(calls, ["zai:true"]);
  assert.equal(coordinator.snapshot("zai"), undefined);
  await coordinator.diagnose(context, "all");
  assert.deepEqual(calls, ["zai:true", "zai:true", "opencode-go:true", "openai-codex:true"]);
  await coordinator.refresh(context);
  assert.equal(coordinator.snapshot("zai")?.diagnostic, undefined);
  assert.deepEqual(calls.slice(-3), ["zai:false", "opencode-go:false", "openai-codex:false"]);
});

test("z.AI adapter diagnostic refresh does not return raw payload values", async () => {
  const secret = "hidden-api-message";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    data: { limits: [{ type: "TOKENS_LIMIT", remaining: secret, modelCode: secret }] },
    msg: secret,
  }), { status: 200 });
  try {
    const result = await new ZaiQuotaAdapter().refresh({
      context: { modelRegistry: { getApiKeyForProvider: async () => "dummy-key" } } as never,
      observedCosts: [],
    }, AbortSignal.timeout(1000), true);
    assert.equal(result.reason, "no recognized quota windows");
    assert.match(result.diagnostic ?? "", /type=TOKENS_LIMIT; parserAccepted=false/);
    assert.match(result.diagnostic ?? "", /remaining=string/);
    assert.doesNotMatch(JSON.stringify(result), /hidden-api-message|dummy-key|modelCode|msg/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("raw quota diagnostics capture complete HTTP bodies and statuses for every provider", async () => {
  const originalFetch = globalThis.fetch;
  const zaiBody = JSON.stringify({ success: true, data: { limits: [{ type: "new-quota-kind", percentage: 22 }] }, privateNote: "fixture-only" });
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("api.z.ai")) return new Response(zaiBody, { status: 200 });
    if (url.includes("opencode.ai")) return new Response('{"error":"go-auth-fixture"}', { status: 401 });
    return new Response("codex-auth-fixture", { status: 403 });
  };
  try {
    const coordinator = new ProviderQuotaCoordinator();
    const context = { modelRegistry: { getApiKeyForProvider: async () => "dummy-test-key" } } as never;
    const raw: RawQuotaResponse[] = [];
    assert.equal((await coordinator.diagnose(context, "zai"))[0]?.reason, "no recognized quota windows");
    assert.equal(raw.length, 0);
    const snapshots = await coordinator.diagnose(context, "all", (response) => raw.push(response));
    assert.deepEqual(snapshots.map((snapshot) => snapshot.state), ["unauthorized", "unauthorized", "unavailable"]);
    assert.deepEqual(raw, [
      { providerId: "opencode-go", status: 401, body: '{"error":"go-auth-fixture"}' },
      { providerId: "openai-codex", status: 403, body: "codex-auth-fixture" },
      { providerId: "zai", status: 200, body: zaiBody },
    ]);
    assert.equal(coordinator.snapshot("zai"), undefined);
    assert.doesNotMatch(JSON.stringify(raw), /dummy-test-key/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("retains the last good quota through transient errors and across reloads", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-quota-cache-"));
  const cache = join(dir, "status-quota", "cache.json");
  let failure = false;
  const adapter: QuotaProviderAdapter = {
    providerId: "zai",
    refresh: async () => failure
      ? { providerId: "zai", state: "unavailable", windows: [], reason: "quota HTTP 429" }
      : { providerId: "zai", state: "fresh", windows: [{ label: "5h", usedPercent: 25 }] },
  };
  try {
    const first = new ProviderQuotaCoordinator([adapter], cache);
    await first.refresh({} as never);
    await first.flush();
    assert.equal(first.snapshot("zai")?.state, "fresh");
    const saved = JSON.parse(await readFile(cache, "utf8"));
    assert.equal((await stat(cache)).mode & 0o777, 0o600);
    assert.equal((await stat(join(dir, "status-quota"))).mode & 0o777, 0o700);
    assert.deepEqual(saved.snapshots[0].snapshot.windows, [{ label: "5h", usedPercent: 25 }]);
    assert.equal(saved.snapshots[0].snapshot.diagnostic, undefined);

    failure = true;
    await first.refresh({} as never);
    assert.equal(first.snapshot("zai")?.windows[0]?.usedPercent, 25);
    const restored = new ProviderQuotaCoordinator([adapter], cache);
    await restored.refresh({} as never);
    assert.equal(restored.snapshot("zai")?.windows[0]?.usedPercent, 25);
    await restored.flush();
    assert.equal(JSON.parse(await readFile(cache, "utf8")).snapshots[0].snapshot.state, "fresh");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("expired quota snapshots are not shown after refresh failure or reload", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-quota-expiry-"));
  const cache = join(dir, "cache.json");
  const adapter: QuotaProviderAdapter = {
    providerId: "zai",
    refresh: async () => ({ providerId: "zai", state: "unavailable", windows: [], reason: "quota HTTP 429" }),
  };
  try {
    await writeFile(cache, JSON.stringify({ version: 1, snapshots: [{
      fetchedAt: Date.now() - 6 * 60_000,
      snapshot: { providerId: "zai", state: "fresh", windows: [{ label: "5h", usedPercent: 25 }] },
    }], observedCosts: [] }));
    const coordinator = new ProviderQuotaCoordinator([adapter], cache);
    await coordinator.refresh({} as never);
    assert.equal(coordinator.snapshot("zai")?.reason, "quota HTTP 429");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("authorization rejection immediately replaces a previously good quota", async () => {
  let unauthorized = false;
  const adapter: QuotaProviderAdapter = {
    providerId: "zai",
    refresh: async () => unauthorized
      ? { providerId: "zai", state: "unauthorized", windows: [], reason: "quota credentials rejected" }
      : { providerId: "zai", state: "fresh", windows: [{ label: "5h", usedPercent: 25 }] },
  };
  const coordinator = new ProviderQuotaCoordinator([adapter], null);
  await coordinator.refresh({} as never);
  unauthorized = true;
  await coordinator.refresh({} as never);
  assert.equal(coordinator.snapshot("zai")?.state, "unauthorized");
});

test("malformed or unwritable caches never interrupt quota refreshes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-quota-invalid-"));
  const cache = join(dir, "cache.json");
  const adapter: QuotaProviderAdapter = {
    providerId: "zai",
    refresh: async () => ({ providerId: "zai", state: "fresh", windows: [{ label: "5h", usedPercent: 25 }] }),
  };
  try {
    await writeFile(cache, "not JSON");
    const valid = new ProviderQuotaCoordinator([adapter], cache);
    await valid.refresh({} as never);
    await valid.flush();
    assert.equal(valid.snapshot("zai")?.state, "fresh");
    assert.equal(JSON.parse(await readFile(cache, "utf8")).version, 1);

    const blocked = new ProviderQuotaCoordinator([adapter], join(cache, "child.json"));
    await blocked.refresh({} as never);
    await blocked.flush();
    assert.equal(blocked.snapshot("zai")?.state, "fresh");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("persists bounded local spend and does not store diagnostic payloads", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-quota-cost-"));
  const cache = join(dir, "cache.json");
  const context = { modelRegistry: { getApiKeyForProvider: async () => undefined } } as never;
  try {
    const first = new ProviderQuotaCoordinator([new OpenCodeGoQuotaAdapter()], cache);
    first.observeCost("opencode-go", 6);
    first.observeCost("zai", 25);
    await first.flush();
    const restored = new ProviderQuotaCoordinator([new OpenCodeGoQuotaAdapter()], cache);
    await restored.refresh(context);
    await restored.flush();
    assert.equal(restored.snapshot("opencode-go")?.windows[0]?.usedPercent, 50);
    const data = JSON.parse(await readFile(cache, "utf8"));
    assert.equal(data.observedCosts.length, 1);
    assert.deepEqual(data.observedCosts.map((cost: { provider: string }) => cost.provider), ["opencode-go"]);
    assert.doesNotMatch(JSON.stringify(data), /diagnostic|raw|token|credential/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("concurrent provider refreshes deduplicate and independent writers merge", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-quota-merge-"));
  const cache = join(dir, "cache.json");
  let release!: () => void;
  let markStarted!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  let requests = 0;
  const zai: QuotaProviderAdapter = {
    providerId: "zai",
    refresh: async () => { requests++; markStarted(); await gate; return { providerId: "zai", state: "fresh", windows: [{ label: "wk", usedPercent: 10 }] }; },
  };
  const codex: QuotaProviderAdapter = {
    providerId: "openai-codex",
    refresh: async () => ({ providerId: "openai-codex", state: "fresh", windows: [{ label: "5h", usedPercent: 20 }] }),
  };
  try {
    const first = new ProviderQuotaCoordinator([zai], cache);
    const second = new ProviderQuotaCoordinator([codex], cache);
    const one = first.refresh({} as never);
    const two = first.refresh({} as never);
    const other = second.refresh({} as never);
    await started;
    assert.equal(requests, 1);
    release();
    await Promise.all([one, two, other]);
    await Promise.all([first.flush(), second.flush()]);
    const data = JSON.parse(await readFile(cache, "utf8"));
    assert.deepEqual(data.snapshots.map((item: { snapshot: { providerId: string } }) => item.snapshot.providerId).sort(), ["openai-codex", "zai"]);
  } finally {
    release();
    await rm(dir, { recursive: true, force: true });
  }
});

test("parses z.AI quota numbers serialized as strings", () => {
  const snapshot = parseZaiUsage({
    success: true,
    data: { limits: [
      { type: "TOKENS_LIMIT", percentage: "37.5", unit: "6", number: "7", nextResetTime: "1900000000" },
      { type: "TIME_LIMIT", currentValue: "12", usage: "100", unit: "3", number: "5" },
    ] },
  });
  assert.equal(snapshot.state, "fresh");
  assert.deepEqual(snapshot.windows.map((window) => window.label), ["wk", "5h"]);
  assert.equal(snapshot.windows[0]?.usedPercent, 37.5);
  assert.equal(snapshot.windows[1]?.usedPercent, 12);
});
