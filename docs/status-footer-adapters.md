# Status footer provider-quota adapters

`contents/extensions/status-footer.ts` preserves the existing two footer rows
and adds a left-aligned MCP row through Pi's `ctx.ui.setFooter()` API. Provider
adapters in `contents/extensions/status-quota.ts` normalize quota data; the renderer does not handle endpoints, credentials,
response schemas, or token-plan assumptions.

## Normalized contract

```ts
interface QuotaProviderAdapter {
  readonly providerId: string;
  refresh(context: QuotaRefreshContext, signal: AbortSignal, diagnostic?: boolean, capture?: CaptureQuotaResponse): Promise<ProviderQuotaSnapshot>;
}

interface QuotaRefreshContext {
  context: ExtensionContext;
  observedCosts: readonly ObservedCost[];
}

interface ProviderQuotaSnapshot {
  providerId: string;
  state: "fresh" | "unavailable" | "unauthorized" | "error";
  windows: ProviderQuotaWindow[];
  reason?: string;
  diagnostic?: string;
}

interface ProviderQuotaWindow {
  label: string;
  usedPercent?: number;
  resetAt?: number;
}
```

An unavailable adapter must never fabricate a percentage from token totals. The renderer shows a short `quota unavailable` state or omits the quota segment according to the configured narrow-width policy.

## Provider adapters

### OpenCode Go

With credentials, fetch `https://opencode.ai/zen/go/v1/usage` and parse the
`usage.rolling`, `usage.weekly`, and `usage.monthly` windows. A failed API
request does not switch to local accounting.

Without credentials, show locally observed spend only if records exist:

- record successful assistant `usage.cost.total` values locally;
- maintain a bounded, machine-local cost history;
- calculate rolling windows:
  - 5 hours: USD 12;
  - 7 days: USD 30;
  - 30 days: USD 60;
- percentage is observed spend divided by the window limit;
- reset is oldest in-window observed record plus the window duration.

Fallback windows carry a `local` label. They cover only Pi-observed spend,
not usage from other clients or installations.

### OpenAI Codex

Use the authenticated Codex usage endpoint used by the Codex provider:

- path: `/wham/usage` relative to the normalized Codex base URL;
- parse `rate_limit.primary_window` and `rate_limit.secondary_window`;
- preserve `used_percent`, `limit_window_seconds`, `reset_after_seconds`, and `reset_at`;
- use provider-reported window labels and reset times rather than assuming 5h/7d;
- do not log or persist the bearer credential or raw response.

Additional rate-limit windows may be returned. Preserve them only when they have a stable label and valid usage fields.

### z.AI

Use the stored z.AI API key and the provider's quota endpoint:

- `GET https://api.z.ai/api/monitor/usage/quota/limit`;
- parse `data.limits[]` entries of type `TOKENS_LIMIT` and `TIME_LIMIT`;
- normalize provider units (5h, weekly, monthly, or future units) from the response's `unit`/`number` fields;
- use the response percentage and reset data when available;
- treat this as best-effort: the endpoint is not part of z.AI's stable public API and response-shape changes must result in `unavailable`, not guessed output.

Raw z.AI responses must stay out of model context and context/request dumps.
Explicit local inspection is available through `/quota-debug` below.

## Cache and refresh

- Persist only normalized fresh snapshots, their fetch timestamps, and observed OpenCode Go cost records to `~/.pi/agent/extensions/status-quota/cache.json` (or the configured agent directory), with mode `0600`. The cache directory and write lock use mode `0700`; raw responses, diagnostics, and credentials are never stored.
- Keep the last good snapshot for up to five minutes after a transient refresh failure; after expiry, show unavailable. An authorization failure is shown immediately. Local cost records are retained for at most 31 days and capped at 10,000 entries.
- Deduplicate concurrent refreshes per provider and use a cross-process lock and atomic replacement when writing cache state. An unreadable or unwritable cache does not block quota refreshes.
- Refresh at session start and after an assistant response (debounced per provider); do not fetch on every footer render. There is no idle timer.
- Sanitize provider errors to `quota unavailable`, `unauthorized`, or `usage refresh failed`; never put response bodies, credentials, or URLs containing secrets in the footer.

## Diagnostics

Run these commands locally after `/reload`:

| Command | View |
| --- | --- |
| `/quota-debug` or `/quota-debug all --raw` | Complete HTTP response bodies and statuses from all three providers, including error responses, in the local TUI editor. |
| `/quota-debug zai`, `/quota-debug opencode-go`, `/quota-debug openai-codex`, or `/quota-debug all` | Sanitized structural summary. |
| `/quota-debug zai --raw` (or another provider) | One provider's complete response. |

Raw review requires a TUI. It excludes request headers and locally stored
credentials, but response bodies may contain private data or echoed secrets.
Cancel to discard, or redact before submitting. Copying requires a second
explicit choice; clipboard managers may retain the text. The extension does
not persist raw responses or send them to the model. Review before sharing.

## Layout

```text
model • thinking       │ context                            session name
provider • cost        │ quota                              cwd (branch)
MCP (1/2): forgejo-clstb(151) · other-server
```

Context occupancy uses Pi's `getContextUsage()` estimate, displayed as
`12.7K / 272K (4.7%)`: used tokens / capacity (percentage). Used thousands
retain one decimal; capacity retains the existing compact formatting. Unknown
values display `?`, including after compaction; percentages above 100% are
not clamped. These are not cumulative billing or cache counters.

Context usage and total session cost are cached per footer instance, keyed by
session-manager identity, persisted leaf ID, model identity, and model capacity.
Ordinary redraws and resizes reuse these values. New persisted entries,
compaction, branch navigation, or model changes trigger recomputation on the
next render; session start/reload creates a fresh cache. Checking the leaf at
render time avoids caching stale state from a `message_end` callback that runs
before Pi persists the assistant entry. Streaming has the same persisted-history
semantics as Pi's context estimate; no per-token history scan is added. Quotas,
reset countdowns, session names, Git branch, and MCP state remain live. Contexts
without a `getLeafId()` API fall back to recomputing rather than guessing a key.

## MCP status row

- Subscribe at extension load time to the public `pi-mcp-adapter/status/v1`
  event bus, before `session_start`. Copy only sanitized names, connected flags,
  and nonnegative integer tool counts; ignore errors and configuration fields.
- The ratio is connected / configured enabled servers. Exclude entries with
  `disabled: true` or status `disabled`. `cached`, `not-connected`, `failed`,
  `needs-auth`, and `blocked` remain in the enabled denominator and unavailable
  group. A trust-blocked definition is not implicitly approved by displaying it.
- Connected servers appear first with counts; unknown counts use `(?)`, while
  a reported zero uses `(0)`. Other entries show names only, all in subdued
  styling. Lazy/cached entries are not described as failures.
- Use `: ` after the aggregate when entries fit and ` · ` between every server,
  including connected/unavailable boundaries. A summary-only row has no colon.
- Colors come from `extensions/status-footer/config.json`
  (`mcp.summary`, `mcp.connected`, `mcp.unavailable`). Values must be theme
  tokens: `dim`, `muted`, `text`, `accent`, `success`, `warning`, or `error`.
  Defaults are `dim` / `success` / `dim`. A missing file is silent; an invalid
  entry falls back per key with one warning at session start. Styling is
  per segment and does not change the row's visible width. The installer copies
  this tracked config, so local color edits are replaced on install.
- Drop unavailable names first when narrow, then omit whole connected entries
  with `… +N`. Preserve the aggregate until even it needs safe truncation.
- Hide the row after a valid snapshot with no enabled servers. Before the first
  snapshot, or after an invalid/unsupported snapshot, show `MCP (?)`; never
  manufacture `0/0`. Adapter 7.0.1's deferred cached startup can publish only
  footer text until normal MCP use initializes it; do not parse that text or
  force initialization just to populate this row. Our explicitly applied
  [7.0.1 startup patch](../patches/pi-mcp-adapter/README.md) fixes publication
  using the already-selected config and validated cache, without connections.
  The user confirmed `MCP (0/2) • forgejo-clstb · radius` immediately after
  `/reload` on 2026-10-03, before invoking MCP.
- No `u:`/`p:` labels yet: the public snapshot has no scope/provenance metadata.
  Do not read config/authentication files to guess it.
- Snapshot changes request a TUI render, including tool-list and connection
  changes. Git branch changes also refresh. Shutdown disposes listeners and
  clears status; `/reload` installs a fresh subscription. Rendering does not
  invoke MCP tools, connect servers, execute credential commands, or do I/O.

Token/cache counters remain in `message-stats.ts`; they do not belong in the provider-quota field.
