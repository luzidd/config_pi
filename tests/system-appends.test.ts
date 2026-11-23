import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import systemAppends from "../contents/extensions/system_appends.ts";
import { visibleWidth, type Component } from "@earendil-works/pi-tui";

test("system appends persist per session, toggle repeatedly in the picker, and inherit on fork", async () => {
  const base = mkdtempSync(join(tmpdir(), "pi-system-appends-"));
  const previous = process.env.PI_CODING_AGENT_DIR;
  try {
    process.env.PI_CODING_AGENT_DIR = base;
    const cwd = join(base, "project");
    mkdirSync(join(base, "system-appends"));
    mkdirSync(join(cwd, ".pi"), { recursive: true });
    writeFileSync(join(base, "system-appends", "adhd.md"), "ADHD rules");
    writeFileSync(join(base, "system-appends", "german.md"), "German rules");
    writeFileSync(join(base, "system-append-defaults.json"), JSON.stringify({ appends: [{ file: "adhd.md", enabled: true }] }));
    let id = "parent";
    let trusted = false;
    const notices: string[] = [];
    const menus: string[][] = [];
    const inputs: string[] = [];
    const ctx = {
      cwd,
      mode: "tui",
      isProjectTrusted: () => trusted,
      sessionManager: { getSessionId: () => id },
      ui: {
        notify: (message: string) => { notices.push(message); },
        custom: async (factory: (tui: { requestRender(): void }, theme: { fg(color: string, text: string): string }, keys: unknown, done: () => void) => Component) => {
          let closed = false;
          const component = factory({ requestRender() {} }, { fg: (_color, text) => text }, {}, () => { closed = true; });
          for (const input of inputs.splice(0)) {
            component.handleInput?.(input);
            menus.push([...component.render(80)]);
          }
          assert.equal(closed, true);
          const layout = component.render(80);
          assert.equal(layout[0], "─".repeat(80));
          assert.equal(layout[1], "  System appends");
          assert.equal(layout[2], "");
          assert.equal(layout.at(-2), "  Esc close");
          for (const width of [1, 4, 20, 80]) {
            component.invalidate();
            assert.ok(component.render(width).every((line) => visibleWidth(line) <= width));
          }
        },
      },
    };
    type Context = typeof ctx;
    type Event = { reason?: string; previousSessionFile?: string; systemPromptOptions: { sections: Record<string, string> } };
    const hooks = new Map<string, (event: Event, ctx: Context) => void>();
    let command!: (args: string, ctx: Context) => Promise<void>;
    const api = {
      on: (name: string, handler: (event: Event, ctx: Context) => void) => hooks.set(name, handler),
      registerCommand: (name: string, options: { handler: typeof command }) => { assert.equal(name, "system-appends"); command = options.handler; },
    } as unknown as ExtensionAPI;
    const run = () => {
      const event: Event = { systemPromptOptions: { sections: { existing: "keep" } } };
      hooks.get("before_agent_start")!(event, ctx);
      return event.systemPromptOptions.sections;
    };
    systemAppends(api);
    assert.deepEqual(run(), { existing: "keep", "system-append-adhd": "ADHD rules" });
    // Toggle ADHD, navigate to German, move it up, toggle it, then close.
    inputs.push("\r", "\u001b[B", "\u001b[1;2A", "\r", "\u001b");
    await command("", ctx);
    assert.equal(menus.length, 5);
    assert.match(menus[3].join("\n"), /\[x\] german.md[\s\S]*\[ \] adhd.md/);
    assert.deepEqual(JSON.parse(readFileSync(join(base, "system-append-state", "parent.json"), "utf8")).appends, [
      { file: "german.md", enabled: true }, { file: "adhd.md", enabled: false },
    ]);
    systemAppends(api); // Reload must read the same saved session state.
    assert.deepEqual(run(), { existing: "keep", "system-append-german": "German rules" });
    const parentFile = join(base, "parent.jsonl");
    writeFileSync(parentFile, JSON.stringify({ id: "parent" }) + "\n");
    id = "child";
    hooks.get("session_start")!({ reason: "fork", previousSessionFile: parentFile, systemPromptOptions: { sections: {} } }, ctx);
    assert.equal(run()["system-append-german"], "German rules");
    await command("german", ctx);
    assert.equal(run()["system-append-german"], undefined);
    id = "parent";
    assert.equal(run()["system-append-german"], "German rules");
    id = "new-session";
    assert.equal(run()["system-append-adhd"], "ADHD rules");
    writeFileSync(join(cwd, ".pi", "system-append-defaults.json"), '{"appends":[]}');
    id = "untrusted";
    assert.equal(run()["system-append-adhd"], "ADHD rules");
    trusted = true;
    id = "trusted";
    assert.deepEqual(run(), { existing: "keep" });
    // Unsafe and duplicate entries must not be injected or silently replaced.
    for (const entries of [
      [{ file: "../outside.md", enabled: true }],
      [{ file: "adhd.md", enabled: true }, { file: "adhd.md", enabled: false }],
    ]) {
      const statePath = join(base, "system-append-state", "trusted.json");
      const raw = JSON.stringify({ appends: entries });
      writeFileSync(statePath, raw);
      assert.deepEqual(run(), { existing: "keep" });
      assert.match(notices.at(-1) ?? "", /invalid append entry/);
      assert.equal(readFileSync(statePath, "utf8"), raw);
    }
  } finally {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(base, { recursive: true, force: true });
  }
});
