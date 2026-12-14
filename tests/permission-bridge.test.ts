import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import type {
  AuthorizerLog,
  AuthorizerVerdict,
  PermissionsService,
  PromptPermissionDetails,
} from "@gotgenes/pi-permission-system";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import permissionBridge, {
  classifyApprovalTargets,
  SessionDecisionStore,
  type ApprovalTarget,
} from "../contents/extensions/permission-bridge.ts";

async function withWorkspace(run: (root: string, cwd: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "pi-permission-bridge-"));
  const cwd = join(root, "workspace");
  await mkdir(cwd);
  try {
    await run(root, cwd);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("read targets inside cwd are unrestricted and external symlinks resolve outside", async () => {
  await withWorkspace(async (root, cwd) => {
    const outside = join(root, "outside", "secret.txt");
    await mkdir(dirname(outside));
    await writeFile(outside, "secret");
    const link = join(cwd, "linked-secret.txt");
    await symlink(relative(cwd, outside), link);

    const insideTargets = await classifyApprovalTargets("read", { path: "inside.txt" }, undefined, cwd);
    const linkedTargets = await classifyApprovalTargets("read", { path: "linked-secret.txt" }, undefined, cwd);

    assert.equal(insideTargets.length, 1);
    assert.equal(insideTargets[0]?.restricted, false);
    assert.equal(linkedTargets.length, 1);
    assert.equal(linkedTargets[0]?.restricted, true);
    assert.equal(linkedTargets[0]?.normalized, outside);
  });
});

test("network targets normalize exact URLs separately from origin scopes", async () => {
  await withWorkspace(async (_root, cwd) => {
    const [target] = await classifyApprovalTargets(
      "fetch_content",
      { url: "HTTPS://Registry.NPMJS.org:443/pi-hermes-memory/latest?view=full#readme" },
      undefined,
      cwd,
    );

    assert.deepEqual(target, {
      kind: "network",
      raw: "HTTPS://Registry.NPMJS.org:443/pi-hermes-memory/latest?view=full#readme",
      normalized: "https://registry.npmjs.org/pi-hermes-memory/latest?view=full",
      scope: "origin:https://registry.npmjs.org",
      restricted: true,
    });
  });
});

test("multi-path read calls classify every target", async () => {
  await withWorkspace(async (root, cwd) => {
    const targets = await classifyApprovalTargets(
      "grep",
      { path: `src;${join(root, "external")}` },
      undefined,
      cwd,
    );

    assert.equal(targets.length, 2);
    assert.equal(targets[0]?.restricted, false);
    assert.equal(targets[1]?.restricted, true);
  });
});

test("session rules remain tool-scoped and a later rule wins", () => {
  const store = new SessionDecisionStore();
  const target: ApprovalTarget = {
    kind: "network",
    raw: "https://example.com/docs/a",
    normalized: "https://example.com/docs/a",
    scope: "origin:https://example.com",
    restricted: true,
  };
  const sibling: ApprovalTarget = {
    ...target,
    raw: "https://example.com/docs/b",
    normalized: "https://example.com/docs/b",
  };

  store.add("allow", "fetch_content", target, "scope");
  assert.equal(store.decision("fetch_content", sibling), "allow");
  assert.equal(store.decision("read", sibling), undefined);

  store.add("deny", "fetch_content", sibling, "target");
  assert.equal(store.decision("fetch_content", sibling), "deny");
  assert.equal(store.decision("fetch_content", target), "allow");
});

test("configured review exclusions match exact tools and invalid config fails closed", async () => {
  await withWorkspace(async (root, cwd) => {
    const config = join(root, "config.json");
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const pi = {
      on: (event: string, handler: (...args: unknown[]) => unknown) => handlers.set(event, handler),
      events: { on: () => () => undefined },
    } as unknown as ExtensionAPI;
    let reviews = 0;
    let warnings = 0;
    const context = {
      cwd, mode: "tui", hasUI: true,
      ui: { editor: async () => { reviews++; return "redacted"; }, notify: () => { warnings++; } },
    } as unknown as ExtensionContext;
    const result = (toolName: string) => handlers.get("tool_result")?.({
      toolCallId: toolName, toolName, input: {}, content: [{ type: "text", text: "raw" }], isError: false,
    }, context);
    await writeFile(config, JSON.stringify({ skipResultReview: { tools: ["read"], mcp: { servers: ["limbs"], tools: ["forgejo_create_issue"] } } }));
    permissionBridge(pi, config);
    await handlers.get("session_start")?.({}, context);
    assert.equal(await result("read"), undefined);
    assert.deepEqual(await result("read-other"), { content: [{ type: "text", text: "redacted" }], details: {}, isError: false });
    assert.equal(reviews, 1);
    const mcpResult = (toolName: string, input: object) => handlers.get("tool_result")?.({
      toolCallId: "mcp-test", toolName, input, content: [{ type: "text", text: "raw" }], isError: false,
    }, context);
    assert.equal(await mcpResult("mcp", { server: "limbs", tool: "limbs_mcp_call" }), undefined);
    assert.equal(await mcpResult("mcp__limbs", { tool: "run" }), undefined);
    assert.equal(await mcpResult("mcp__limbs__run", {}), undefined);
    assert.equal(await mcpResult("mcp", { server: "forgejo", tool: "forgejo_create_issue" }), undefined);
    assert.equal(await mcpResult("mcp__forgejo", { tool: "create_issue" }), undefined);
    assert.equal(await mcpResult("mcp__forgejo__create_issue", {}), undefined);
    const reviewed = { content: [{ type: "text", text: "redacted" }], details: {}, isError: false };
    assert.deepEqual(await mcpResult("mcp", { server: "other", tool: "run" }), reviewed);
    assert.deepEqual(await mcpResult("mcp", { server: "other", tool: "forgejo_create_issue" }), reviewed);
    assert.deepEqual(await mcpResult("mcp__forgejo__delete_issue", {}), reviewed);
    assert.deepEqual(await mcpResult("mcp", { tool: "limbs_run" }), reviewed);
    assert.deepEqual(await mcpResult("mcp", { server: "limbs", search: "run" }), reviewed);
    assert.deepEqual(await mcpResult("codemode", { code: "x" }), reviewed);
    assert.deepEqual(await mcpResult("mcp__limbs2__run", {}), reviewed);
    await writeFile(config, JSON.stringify({ skipResultReview: { tools: ["read", "*"] } }));
    await handlers.get("session_start")?.({}, context);
    assert.deepEqual(await result("read"), { content: [{ type: "text", text: "redacted" }], details: {}, isError: false });
    assert.equal(warnings, 1);
  });
});

test("review bypass is scoped to approved calls and exempt tools", async () => {
  await withWorkspace(async (_root, cwd) => {
    const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
    const eventHandlers = new Map<string, Array<(payload: unknown) => unknown>>();
    let authorizer:
      | ((details: PromptPermissionDetails, query: never, log: AuthorizerLog) => Promise<AuthorizerVerdict>)
      | undefined;
    let editorCalls = 0;
    let editorPrompt = "";
    let selectOptions: string[] = [];

    const service = {
      registerAuthorizer(name: string, callback: typeof authorizer) {
        assert.equal(name, "interactive-review");
        authorizer = callback;
        return () => {
          authorizer = undefined;
        };
      },
    } as unknown as PermissionsService;
    const services = new Map<string, PermissionsService>([["session-1", service]]);
    const serviceKey = Symbol.for("@gotgenes/pi-permission-system:session-services");
    (globalThis as Record<symbol, unknown>)[serviceKey] = services;

    const pi = {
      on(event: string, handler: (...args: unknown[]) => unknown) {
        const registered = handlers.get(event) ?? [];
        registered.push(handler);
        handlers.set(event, registered);
        return () => undefined;
      },
      events: {
        on(event: string, handler: (payload: unknown) => unknown) {
          const registered = eventHandlers.get(event) ?? [];
          registered.push(handler);
          eventHandlers.set(event, registered);
          return () => undefined;
        },
      },
    } as unknown as ExtensionAPI;
    permissionBridge(pi, join(cwd, "missing-review-config.json"));

    const context = {
      cwd,
      hasUI: true,
      mode: "tui",
      ui: {
        select: async (_prompt: string, options: string[]) => {
          selectOptions = options;
          return "Approve without result review";
        },
        editor: async (prompt: string) => {
          editorCalls += 1;
          editorPrompt = prompt;
          return "edited";
        },
      },
    } as unknown as ExtensionContext;

    await handlers.get("session_start")?.[0]?.({}, context);

    const systemPromptOptions = { sections: {} as Record<string, string> };
    await handlers.get("before_agent_start")?.[0]?.({ systemPromptOptions }, context);
    assert.match(systemPromptOptions.sections.tool_result_review, /not necessarily reviewed/);
    assert.match(systemPromptOptions.sections.tool_result_review, /\"Approve without result review\" sends the original result directly/);
    assert.match(systemPromptOptions.sections.tool_result_review, /edit or redact it, or withhold it/);

    await eventHandlers.get("permissions:ready")?.[0]?.({
      sessionId: "session-1",
      adjudicatesLocally: true,
    });
    assert.ok(authorizer);


    const details = {
      requestId: "perm-1",
      source: "tool_call",
      agentName: null,
      toolCallId: "call-skip",
      toolName: "fetch_content",
      target: "https://example.com/docs",
      payload: {
        kind: "tool",
        request: {
          requester: { agentName: null, forwarded: false, sessionId: null },
          surface: "fetch_content",
          toolName: "fetch_content",
          invokedToolName: null,
          value: "fetch_content",
          matchedPattern: "*",
          matchedSpelling: null,
          commandContext: null,
          executedUnit: null,
          decidingPath: null,
        },
        evidence: [],
        annotations: [],
      },
    } satisfies PromptPermissionDetails;
    const log = { review() {}, debug() {} };
    const verdict = await authorizer(details, undefined as never, log);
    assert.deepEqual(verdict, { kind: "allow" });
    assert.equal(selectOptions[0], "Deny");

    const skipped = await handlers.get("tool_result")?.[0]?.({
      type: "tool_result",
      toolCallId: "call-skip",
      toolName: "fetch_content",
      input: { url: "https://example.com/docs" },
      content: [{ type: "text", text: "raw" }],
      details: { secret: "preserved only on bypass" },
      isError: false,
    }, context);
    assert.equal(skipped, undefined);
    assert.equal(editorCalls, 0);

    const reviewed = await handlers.get("tool_result")?.[0]?.({
      type: "tool_result",
      toolCallId: "call-other",
      toolName: "read",
      input: { path: "README.md" },
      content: [{ type: "text", text: "raw\nsecond\nthird" }],
      details: { secret: "must be removed" },
      isError: false,
    }, context);
    assert.deepEqual(reviewed, {
      content: [{ type: "text", text: "edited" }],
      // Edited results clear details so raw paths, output, or secrets cannot
      // leak through metadata instead of the released text.
      details: {},
      isError: false,
    });
    assert.equal(editorCalls, 1);
    assert.equal(editorPrompt, 'Tool result review\n\nTool: read (call-other)\nInput: {"path":"README.md"}\n\nResult: 3 lines');
    assert.doesNotMatch(editorPrompt, /Submit to release|Ctrl\+G|Tool call:/);

    const todoDetails = {
      op: "init",
      phases: [{ name: "Work", tasks: [{ content: "Keep the plan", status: "in_progress" }] }],
    };
    const todoResult = await handlers.get("tool_result")?.[0]?.({
      type: "tool_result",
      toolCallId: "call-todo",
      toolName: "todo",
      input: { op: "init" },
      content: [{ type: "text", text: "Remaining items: Keep the plan" }],
      details: todoDetails,
      isError: false,
    }, context);
    assert.equal(todoResult, undefined, "todo result and phase snapshot pass through unchanged");
    assert.equal(editorCalls, 1, "todo result does not open the review editor");

    const editResult = await handlers.get("tool_result")?.[0]?.({
      type: "tool_result",
      toolCallId: "call-edit",
      toolName: "edit",
      input: { path: "README.md" },
      content: [{ type: "text", text: "Updated README.md" }],
      details: { diff: "original edit details" },
      isError: false,
    }, context);
    assert.equal(editResult, undefined, "edit result passes through unchanged");
    assert.equal(editorCalls, 1, "edit result does not open the review editor");

    const writeResult = await handlers.get("tool_result")?.[0]?.({
      type: "tool_result",
      toolCallId: "call-write",
      toolName: "write",
      input: { path: "notes.md", content: "New notes" },
      content: [{ type: "text", text: "Wrote notes.md" }],
      details: { path: "notes.md" },
      isError: false,
    }, context);
    assert.equal(writeResult, undefined, "write result passes through unchanged");
    assert.equal(editorCalls, 1, "write result does not open the review editor");

    const laterRead = await handlers.get("tool_result")?.[0]?.({
      type: "tool_result",
      toolCallId: "call-later-read",
      toolName: "read",
      input: { path: "README.md" },
      content: [{ type: "text", text: "raw" }],
      details: { secret: "must still be removed" },
      isError: false,
    }, context);
    assert.deepEqual(laterRead, {
      content: [{ type: "text", text: "edited" }],
      details: {},
      isError: false,
    });
    assert.equal(editorCalls, 2, "later read results still require review");
    assert.match(editorPrompt, /Result: 1 line$/);

    // Other tools retain their existing headers and all review semantics.
    await handlers.get("tool_result")?.[0]?.({
      toolCallId: "call-bash", toolName: "bash", input: { command: "echo fixture" },
      content: [{ type: "text", text: "fixture" }], isError: true,
    }, context);
    assert.match(editorPrompt, /^Review tool result before model access\nTool call: bash/);
    assert.match(editorPrompt, /Submit to release, cancel to withhold/);

    for (const answer of [undefined, ""]) {
      const cancelled = await handlers.get("tool_result")?.[0]?.({
        toolCallId: "call-cancel", toolName: "read", input: { path: "fixture.txt" },
        content: [{ type: "text", text: "raw" }], details: { private: "fixture" }, isError: false,
      }, { ...context, ui: { ...context.ui, editor: async () => answer } });
      assert.deepEqual(cancelled, {
        content: [{ type: "text", text: "[Tool result withheld by the user before model access]" }],
        details: {}, isError: true,
      });
    }

    await handlers.get("session_shutdown")?.[0]?.({}, context);
    delete (globalThis as Record<symbol, unknown>)[serviceKey];
  });
});

// ── One decision per call ──────────────────────────────────────────────────

const SERVICE_KEY = Symbol.for("@gotgenes/pi-permission-system:session-services");

function permissionDetails(options: {
  toolCallId: string;
  surface: string;
  matchedPattern: string;
  path?: string;
  toolName?: string;
  value?: string;
  kind?: "mcp" | "tool";
}): PromptPermissionDetails {
  return {
    requestId: `perm-${options.toolCallId}-${options.surface}`,
    source: "tool_call",
    agentName: null,
    toolCallId: options.toolCallId,
    toolName: options.toolName ?? "read",
    target: options.path,
    payload: {
      // The permission system marks MCP checks with their own payload kind.
      kind: options.kind ?? (options.toolName === "mcp" ? "mcp" : "tool"),
      request: {
        requester: { agentName: null, forwarded: false, sessionId: null },
        surface: options.surface,
        toolName: options.toolName ?? "read",
        invokedToolName: null,
        value: options.value ?? options.path ?? "",
        matchedPattern: options.matchedPattern,
        matchedSpelling: null,
        commandContext: null,
        executedUnit: null,
        decidingPath: null,
      },
      evidence: [],
      annotations: [],
    },
  } as unknown as PromptPermissionDetails;
}

async function bridgeHarness(cwd: string, answer: string | (() => string)) {
  const handlers = new Map<string, Array<(...args: unknown[]) => unknown>>();
  const serviceEvents = new Map<string, Array<(payload: unknown) => unknown>>();
  let authorizer:
    | ((details: PromptPermissionDetails, query: never, log: AuthorizerLog) => Promise<AuthorizerVerdict>)
    | undefined;
  const prompts: string[] = [];
  const editors: Array<[string, string]> = [];
  const notices: string[] = [];
  let editorAnswer: string | undefined;
  const service = {
    registerAuthorizer(_name: string, callback: typeof authorizer) {
      authorizer = callback;
      return () => { authorizer = undefined; };
    },
  } as unknown as PermissionsService;
  (globalThis as Record<symbol, unknown>)[SERVICE_KEY] = new Map<string, PermissionsService>([["session", service]]);

  const pi = {
    on(event: string, handler: (...args: unknown[]) => unknown) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => undefined;
    },
    events: {
      on(_event: string, handler: (payload: unknown) => unknown) {
        const list = serviceEvents.get("ready") ?? [];
        list.push(handler);
        serviceEvents.set("ready", list);
        return () => undefined;
      },
    },
  } as unknown as ExtensionAPI;
  permissionBridge(pi, join(cwd, "missing-review-config.json"));

  const context = {
    cwd,
    hasUI: true,
    mode: "tui",
    ui: {
      select: async (prompt: string) => {
        prompts.push(prompt);
        return typeof answer === "function" ? answer() : answer;
      },
      editor: async (title: string, prefill: string) => {
        editors.push([title, prefill]);
        return editorAnswer;
      },
      notify: (message: string) => { notices.push(message); },
    },
  } as unknown as ExtensionContext;

  await handlers.get("session_start")?.[0]?.({}, context);
  await serviceEvents.get("ready")?.[0]?.({ sessionId: "session", adjudicatesLocally: true });
  assert.ok(authorizer);

  return {
    authorize: (details: PromptPermissionDetails) =>
      authorizer!(details, undefined as never, { review() {}, debug() {} } as unknown as AuthorizerLog),
    finish: async (toolCallId: string, toolName = "read", input: Record<string, unknown> = {}, parentToolCallId?: string, extras: Record<string, unknown> = {}) => {
      return handlers.get("tool_result")?.[0]?.({
        toolCallId, toolName, input, isError: false,
        ...(parentToolCallId ? { parentToolCallId } : {}),
        content: [{ type: "text", text: "fixture" }], ...extras,
      }, context);
    },
    toolCall: (toolCallId: string, toolName: string, input: Record<string, unknown>, parentToolCallId?: string) => {
      handlers.get("tool_call")?.[0]?.({
        toolCallId, toolName, input,
        ...(parentToolCallId ? { parentToolCallId } : {}),
      }, context);
    },
    prompts: () => prompts,
    editorCalls: () => editors,
    notices: () => notices,
    setEditorAnswer: (value: string | undefined) => { editorAnswer = value; },
    selects: () => prompts.length,
    cleanup: () => { delete (globalThis as Record<symbol, unknown>)[SERVICE_KEY]; },
  };
}

test("one approval covers every gate of the same call and targets", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Allow once");
    try {
      const path = "../shared/SKILL.md";
      const first = await harness.authorize(permissionDetails({ toolCallId: "call-1", surface: "skill", matchedPattern: "skill", path }));
      const second = await harness.authorize(permissionDetails({ toolCallId: "call-1", surface: "read", matchedPattern: "*", path }));
      assert.deepEqual(first, { kind: "allow" });
      assert.deepEqual(second, { kind: "allow" });
      assert.equal(harness.selects(), 1, "the second gate reuses the approval");

      await harness.authorize(permissionDetails({ toolCallId: "call-2", surface: "read", matchedPattern: "*", path }));
      assert.equal(harness.selects(), 2, "a different call still asks");

      await harness.authorize(permissionDetails({ toolCallId: "call-2", surface: "path", matchedPattern: "path", path: "../shared/other.txt" }));
      assert.equal(harness.selects(), 3, "a different target still asks");
    } finally {
      harness.cleanup();
    }
  });
});

test("a denial is never reused and the approval expires with the call", async () => {
  await withWorkspace(async (_root, cwd) => {
    const denying = await bridgeHarness(cwd, "Deny");
    try {
      const path = "../shared/SKILL.md";
      await denying.authorize(permissionDetails({ toolCallId: "call-1", surface: "skill", matchedPattern: "skill", path }));
      await denying.authorize(permissionDetails({ toolCallId: "call-1", surface: "read", matchedPattern: "*", path }));
      assert.equal(denying.selects(), 2, "a denial does not authorize later gates");
    } finally {
      denying.cleanup();
    }

    const allowing = await bridgeHarness(cwd, "Allow once");
    try {
      const path = "../shared/SKILL.md";
      await allowing.authorize(permissionDetails({ toolCallId: "call-9", surface: "skill", matchedPattern: "skill", path }));
      assert.equal(allowing.selects(), 1);
      await allowing.finish("call-9");
      await allowing.authorize(permissionDetails({ toolCallId: "call-9", surface: "read", matchedPattern: "*", path }));
      assert.equal(allowing.selects(), 2, "the record is dropped when the call finishes");
    } finally {
      allowing.cleanup();
    }
  });
});

test("a request value equal to the tool name is not repeated", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Deny");
    try {
      // Direct MCP tools surface their arguments as upstream evidence, and the
      // policy value is only the tool name again.
      await harness.authorize({
        ...permissionDetails({
          toolCallId: "call-evidence", toolName: "forgejo-clstb_search_repos", kind: "mcp",
          surface: "forgejo-clstb_search_repos", matchedPattern: "forgejo-clstb_search_repos",
          value: "forgejo-clstb_search_repos",
        }),
        payload: {
          ...permissionDetails({
            toolCallId: "call-evidence", toolName: "forgejo-clstb_search_repos", kind: "mcp",
            surface: "forgejo-clstb_search_repos", matchedPattern: "forgejo-clstb_search_repos",
            value: "forgejo-clstb_search_repos",
          }).payload,
          evidence: [{ label: "input", text: 'with input {"q":"pi"}', detail: null }],
        },
      } as unknown as PromptPermissionDetails);
      const prompt = harness.prompts()[0] ?? "";
      assert.doesNotMatch(prompt, /^Request:/m);
      assert.match(prompt, /^input: with input \{"q":"pi"\}$/m);
    } finally {
      harness.cleanup();
    }
  });
});

test("MCP approval shows server, tool, and arguments that the policy ask omits", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Deny");
    try {
      // Direct MCP tools carry their own arguments.
      harness.toolCall("call-direct", "forgejo-clstb_search_repos", { q: "fixture", limit: 5 });
      await harness.authorize(permissionDetails({
        toolCallId: "call-direct",
        toolName: "forgejo-clstb_search_repos",
        kind: "mcp",
        surface: "forgejo-clstb_search_repos",
        matchedPattern: "forgejo-clstb_search_repos",
        value: "forgejo-clstb_search_repos",
      }));
      const [prompt = ""] = harness.prompts();
      assert.match(prompt, /^Tool call approval \(Rule: forgejo-clstb_search_repos\)\nTool: forgejo-clstb_search_repos\ninput: /);
      assert.doesNotMatch(prompt, /^Request:/m, "the input line replaces the policy target");
      assert.match(prompt, /input: \{"q":"fixture","limit":5\}/);
      assert.equal(harness.selects(), 1);

      // Gateway operations without a tool dispatch still ask, and show theirs.
      harness.toolCall("call-search", "mcp", { search: "search_repos", server: "forgejo-clstb", limit: 5 });
      await harness.authorize(permissionDetails({
        toolCallId: "call-search",
        toolName: "mcp",
        surface: "mcp",
        matchedPattern: "*",
        value: "mcp_server_forgejo-clstb",
      }));
      assert.match(harness.prompts()[1] ?? "", /input: server=forgejo-clstb search=search_repos/);
    } finally {
      harness.cleanup();
    }
  });
});

test("MCP argument rendering stays single-line, bounded, and terminal-safe", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Deny");
    try {
      harness.toolCall("call-long", "srv\u001b[31m_run", {
        body: "x".repeat(900),
        newline: "a\nb",
      });
      await harness.authorize(permissionDetails({
        toolCallId: "call-long",
        toolName: "srv\u001b[31m_run",
        kind: "mcp",
        surface: "srv_run",
        matchedPattern: "srv_run",
        value: "srv_run",
      }));
      const prompt = harness.prompts()[0] ?? "";
      const inputLine = prompt.split("\n").find((line) => line.startsWith("input: ")) ?? "";
      assert.ok(inputLine.length > 0);
      assert.doesNotMatch(inputLine, /[\u0000-\u001f\u007f-\u009f]/);
      assert.match(inputLine, /… \(truncated, \d+ characters; choose "View full arguments"\)$/);
      const shown = (inputLine.match(/x/g) ?? []).length;
      assert.ok(shown >= 400 && shown <= 500, `shows a bounded preview (${shown} chars)`);
    } finally {
      harness.cleanup();
    }
  });
});

test("long MCP arguments can be inspected in full before deciding", async () => {
  await withWorkspace(async (_root, cwd) => {
    // Alternate between inspecting and deciding.
    const answers = ["View full arguments", "Deny", "View full arguments", "Deny"];
    const harness = await bridgeHarness(cwd, () => answers.shift() ?? "Deny");
    try {
      const body = "y".repeat(800);
      harness.toolCall("call-view", "srv_create", { body });
      const view = await harness.authorize(permissionDetails({
        toolCallId: "call-view", toolName: "srv_create", kind: "mcp", surface: "srv_create",
        matchedPattern: "srv_create", value: "srv_create",
      }));
      assert.deepEqual(view, { kind: "deny", reason: "The user denied this tool call." });
      assert.equal(harness.selects(), 2, "returns to the approval prompt after viewing");
      const [title, content] = harness.editorCalls()[0] ?? [];
      assert.match(title ?? "", /read only; changes are ignored/);
      assert.match(content ?? "", new RegExp(`\\{"body":"${body}"\\}`));
      assert.deepEqual(harness.notices(), [], "an unmodified view is silent");

      // A modified view must not silently look like an edited call.
      harness.setEditorAnswer('{"body":"tampered"}');
      harness.toolCall("call-view-2", "srv_create", { body });
      await harness.authorize(permissionDetails({
        toolCallId: "call-view-2", toolName: "srv_create", kind: "mcp", surface: "srv_create",
        matchedPattern: "srv_create", value: "srv_create",
      }));
      assert.equal(harness.selects(), 4, "the same approval prompt is shown again");
      assert.match(harness.notices().join("\n"), /read only/);
      assert.match(harness.notices().join("\n"), /unchanged/);
    } finally {
      harness.cleanup();
    }
  });
});

test("short MCP arguments offer no viewer step", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Deny");
    try {
      harness.toolCall("call-short", "srv_search_repos", { limit: 5 });
      await harness.authorize(permissionDetails({
        toolCallId: "call-short", toolName: "srv_search_repos", kind: "mcp", surface: "srv_search_repos",
        matchedPattern: "srv_search_repos", value: "srv_search_repos",
      }));
      assert.equal(harness.editorCalls().length, 0);
      assert.equal(harness.selects(), 1);
    } finally {
      harness.cleanup();
    }
  });
});

test("an MCP tool dispatch defers to the nested call", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Allow once");
    try {
      harness.toolCall("call-parent", "mcp", { tool: "srv_run", args: { a: 1 } });
      const outer = await harness.authorize(permissionDetails({
        toolCallId: "call-parent", toolName: "mcp", surface: "mcp",
        matchedPattern: "*", value: "mcp_call",
      }));
      assert.deepEqual(outer, { kind: "allow" });
      assert.equal(harness.selects(), 0, "the container itself never asks");

      harness.toolCall("call-parent/1", "srv_run", { a: 1 });
      const inner = await harness.authorize(permissionDetails({
        toolCallId: "call-parent/1", toolName: "srv_run", kind: "mcp", surface: "srv_run",
        matchedPattern: "srv_run", value: "srv_run",
      }));
      assert.deepEqual(inner, { kind: "allow" });
      assert.equal(harness.selects(), 1, "the dispatched tool asks once");
      assert.match(harness.prompts()[0] ?? "", /input: \{"a":1\}/);
    } finally {
      harness.cleanup();
    }
  });
});

test("codemode defers while its nested calls still ask", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Allow once");
    try {
      harness.toolCall("call-script", "codemode", { script: "await tools.bash({ command: 'echo hi' })" });
      const script = await harness.authorize(permissionDetails({
        toolCallId: "call-script", toolName: "codemode", surface: "codemode",
        matchedPattern: "codemode", value: "codemode",
      }));
      assert.deepEqual(script, { kind: "allow" });
      assert.equal(harness.selects(), 0, "the script container never asks");

      harness.toolCall("call-script/1", "bash", { command: "echo hi" });
      await harness.authorize(permissionDetails({
        toolCallId: "call-script/1", toolName: "bash", surface: "bash",
        matchedPattern: "bash", value: "echo hi",
      }));
      assert.equal(harness.selects(), 1, "the contained call asks");
    } finally {
      harness.cleanup();
    }
  });
});

test("MCP gateway operations without a nested tool still ask", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Deny");
    try {
      const operations: Array<[string, Record<string, unknown>]> = [
        ["search", { search: "repos", server: "srv" }],
        ["describe", { describe: "srv_run", server: "srv" }],
        ["connect", { connect: "srv" }],
        ["install", { action: "install", url: "https://example.invalid/mcp" }],
      ];
      for (const [index, [name, input]] of operations.entries()) {
        const id = `call-op-${index}`;
        harness.toolCall(id, "mcp", input);
        await harness.authorize(permissionDetails({
          toolCallId: id, toolName: "mcp", surface: "mcp",
          matchedPattern: "*", value: "mcp_status",
        }));
        assert.equal(harness.selects(), index + 1, `${name} still asks`);
      }
    } finally {
      harness.cleanup();
    }
  });
});

test("an unmodified review release keeps details and structured output", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Deny");
    try {
      const details = { truncation: { kind: "none" } };
      // Submitting without changes is a release, not an edit: nothing to clear.
      harness.setEditorAnswer("fixture");
      const unchanged = await harness.finish("call-keep", "read", { path: "a" }, undefined, {
        details, structuredContent: { rows: 3 },
      });
      assert.equal(unchanged, undefined, "no modification is reported to Pi");
      assert.equal(harness.editorCalls().length, 1);

      // An actual edit may no longer match the structured payload, so it goes.
      harness.setEditorAnswer("redacted");
      const edited = await harness.finish("call-edit", "read", { path: "a" }, undefined, {
        details, structuredContent: { rows: 3 },
      });
      assert.deepEqual(edited, {
        content: [{ type: "text", text: "redacted" }], details: {}, isError: false,
      });
    } finally {
      harness.cleanup();
    }
  });
});

test("non-text results require explicit approval and preserve redacted text", async () => {
  await withWorkspace(async (_root, cwd) => {
    let answer = "Allow once";
    const harness = await bridgeHarness(cwd, () => answer);
    try {
      const image = { type: "image", mimeType: "image/png", data: "fixture" };
      assert.equal(await harness.finish("image", "read", {}, undefined, { content: [image] }), undefined);
      assert.match(harness.prompts()[0] ?? "", /non-text block\(s\) not displayed/);
      harness.setEditorAnswer("redacted");
      const mixed = await harness.finish("mixed", "read", {}, undefined, {
        content: [{ type: "text", text: "private" }, image], details: { private: true },
      });
      assert.deepEqual(mixed, { content: [{ type: "text", text: "redacted" }, image], details: {}, isError: false });
      assert.equal(harness.editorCalls()[0]?.[1], "private");
      answer = "Withhold";
      const denied = await harness.finish("denied", "read", {}, undefined, { content: [image] });
      assert.deepEqual(denied, { content: [{ type: "text", text: "[Tool result withheld by the user before model access]" }], details: {}, isError: true });
      harness.setEditorAnswer(undefined);
      const cancelled = await harness.finish("cancelled", "read", {}, undefined, { content: [{ type: "text", text: "private" }, image] });
      assert.deepEqual(cancelled, denied);
    } finally {
      harness.cleanup();
    }
  });
});

test("only the model-facing result of a container call is reviewed", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Deny");
    try {
      harness.setEditorAnswer("edited");

      // A proxy dispatch: the nested result is plumbing, the wrapper's result
      // is what the model reads.
      harness.toolCall("call-p", "mcp", { tool: "srv_run", args: {} });
      harness.toolCall("call-p/1", "srv_run", {}, "call-p");
      const inner = await harness.finish("call-p/1", "srv_run", {}, "call-p");
      assert.equal(inner, undefined, "the nested result does not reach the model");
      assert.equal(harness.editorCalls().length, 0);

      const outer = await harness.finish("call-p", "mcp", { tool: "srv_run", args: {} });
      assert.deepEqual(outer, {
        content: [{ type: "text", text: "edited" }], details: {}, isError: false,
      }, "the wrapper result is reviewed exactly once");
      assert.equal(harness.editorCalls().length, 1);

      // Codemode synthesizes its own output; nested results never reach the
      // model, so the script output is the only thing to review.
      harness.toolCall("call-script", "codemode", { code: "await tools.read({ path: 'a' })" });
      harness.toolCall("call-script/1", "read", { path: "a" }, "call-script");
      await harness.finish("call-script/1", "read", { path: "a" }, "call-script");
      const script = await harness.finish("call-script", "codemode", { code: "x" });
      assert.deepEqual(script, {
        content: [{ type: "text", text: "edited" }], details: {}, isError: false,
      }, "the script output is reviewed");
      assert.equal(harness.editorCalls().length, 2, "one review per container call");

      // A gateway operation has no nested calls; its own result is reviewed.
      harness.toolCall("call-search", "mcp", { search: "repos", server: "srv" });
      const search = await harness.finish("call-search", "mcp", { search: "repos", server: "srv" });
      assert.deepEqual(search, {
        content: [{ type: "text", text: "edited" }], details: {}, isError: false,
      });
      assert.equal(harness.editorCalls().length, 3);
    } finally {
      harness.cleanup();
    }
  });
});

test("choosing no result review on a nested call covers the container", async () => {
  await withWorkspace(async (_root, cwd) => {
    const harness = await bridgeHarness(cwd, "Approve without result review");
    try {
      // The container is deferred, so the decision is taken on the nested call.
      harness.toolCall("call-p", "mcp", { tool: "srv_run", args: { a: 1 } });
      harness.toolCall("call-p/1", "srv_run", { a: 1 }, "call-p");
      const approve = await harness.authorize(permissionDetails({
        toolCallId: "call-p/1", toolName: "srv_run", kind: "mcp", surface: "srv_run",
        matchedPattern: "srv_run", value: "srv_run",
      }));
      assert.deepEqual(approve, { kind: "allow" });
      assert.equal(harness.selects(), 1);

      await harness.finish("call-p/1", "srv_run", { a: 1 }, "call-p");
      const outer = await harness.finish("call-p", "mcp", { tool: "srv_run", args: { a: 1 } });
      assert.equal(outer, undefined, "the container result is not reviewed either");
      assert.deepEqual(harness.editorCalls().length, 0);
    } finally {
      harness.cleanup();
    }
  });
});
