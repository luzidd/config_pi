import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getKeybindings, setKeybindings, visibleWidth } from "@earendil-works/pi-tui";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { KeybindingsManager } from "../node_modules/@earendil-works/pi-coding-agent/dist/core/keybindings.js";
import { ExtensionEditorComponent } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/components/extension-editor.js";
import { initTheme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import permissionBridge from "../contents/extensions/permission-bridge.ts";

// Exercise the pinned Pi editor itself, not a substitute rendering implementation.
function reviewHarness() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  permissionBridge({
    on: (name: string, handler: (...args: unknown[]) => unknown) => { handlers.set(name, handler); },
    events: { on: () => () => undefined },
  } as unknown as ExtensionAPI);
  const review = handlers.get("tool_result");
  assert.ok(review);
  return review;
}

const withheld = {
  content: [{ type: "text", text: "[Tool result withheld by the user before model access]" }],
  details: {}, isError: true,
};

test("read review renders long identifiers, wrapped input, empty and large results in the pinned editor", async () => {
  initTheme("dark", false);
  const previous = getKeybindings();
  const keys = new KeybindingsManager();
  setKeybindings(keys);
  try {
    const review = reviewHarness();
    for (const original of ["", "fixture", Array.from({ length: 2000 }, (_, i) => `fixture line ${i}`).join("\n")]) {
      const result = await review({
        toolName: "read", toolCallId: `call-${"x".repeat(180)}`,
        input: { path: `${"directory/".repeat(80)}fixture.txt`, offset: 1, limit: 2000 },
        content: [{ type: "text", text: original }], details: { private: "fixture" }, isError: false,
      }, { mode: "tui", ui: { editor: async (title: string, prefill: string) => {
        assert.equal(prefill, original);
        assert.match(title, /^Tool result review\n\nTool: read/);
        assert.match(title, /Input: .*\.\.\.\n\nResult:/);
        assert.match(title, new RegExp(`Result: ${original === "" ? 0 : original.split("\n").length} lines?$`));
        let submitted: string | undefined;
        const component = new ExtensionEditorComponent(
          { terminal: { rows: 24, columns: 80 }, requestRender: () => undefined } as never,
          keys, title, prefill, (text) => { submitted = text; }, () => undefined,
        );
        for (const width of [24, 40, 80, 160]) {
          const rows = component.render(width);
          assert.ok(rows.every((row) => visibleWidth(row) <= width), `overflow at ${width}`);
          assert.match(rows.join("\n"), /submit/);
        }
        component.handleInput("\r");
        assert.equal(submitted, original);
        return submitted;
      } } } as unknown as ExtensionContext);
      // Submitting without changes releases the result as written: no
      // replacement, so Pi keeps the original details and structured output.
      // An empty submission is still a withhold, not an empty release.
      assert.deepEqual(result, original === "" ? withheld : undefined);
    }
  } finally {
    setKeybindings(previous);
  }
});

test("read editor supports edit-submit, newline, cancel, and external editor without changing review policy", async () => {
  initTheme("dark", false);
  const previous = getKeybindings();
  const keys = new KeybindingsManager();
  setKeybindings(keys);
  const root = await mkdtemp(join(tmpdir(), "read-review-editor-"));
  try {
    let submitted: string | undefined;
    let cancelled = false;
    let stopped = 0;
    let started = 0;
    let resume: () => void = () => undefined;
    const resumed = new Promise<void>((resolve) => { resume = resolve; });
    const script = join(root, "editor.mjs");
    // This local fixture editor replaces only synthetic review content.
    await writeFile(script, 'import { writeFileSync } from "node:fs"; writeFileSync(process.argv[2], "redacted externally\\n");');
    const makeComponent = () => new ExtensionEditorComponent(
      { terminal: { rows: 24, columns: 80 }, requestRender: () => undefined,
        stop: () => { stopped++; }, start: () => { started++; resume(); } } as never,
      keys, "Tool result review", "fixture", (text) => { submitted = text; },
      () => { cancelled = true; }, undefined, `${process.execPath} ${script}`,
    );
    const component = makeComponent();
    component.handleInput("\n"); // Ctrl+J inserts a newline rather than submitting.
    assert.equal(submitted, undefined);
    component.handleInput("x"); // Keep an internal newline; Pi trims boundary whitespace on submit.
    component.handleInput("\r");
    assert.match(submitted ?? "", /\n/);
    submitted = undefined;
    makeComponent().handleInput("\u001b");
    assert.equal(cancelled, true);
    assert.equal(submitted, undefined);
    cancelled = false;
    makeComponent().handleInput("\u0003"); // Ctrl+C is the other default cancel binding.
    assert.equal(cancelled, true);
    const external = makeComponent();
    external.handleInput("\u0007"); // Exercise Ctrl+G through the public key handler.
    await resumed;
    assert.equal(stopped, 1);
    assert.equal(started, 1);
    external.handleInput("\r");
    assert.equal(submitted, "redacted externally");

    const review = reviewHarness();
    for (const content of [
      [{ type: "image", data: "fixture", mimeType: "image/png" }],
      [{ type: "text", text: "fixture" }, { type: "image", data: "fixture", mimeType: "image/png" }],
    ]) {
      const notices: string[] = [];
      const result = await review({ toolName: "read", toolCallId: "image", input: {}, content }, {
        mode: "tui", ui: { notify: (text: string) => { notices.push(text); },
          editor: async () => { assert.fail("non-text result must not open the text editor"); } },
      });
      assert.deepEqual(result, withheld);
      assert.deepEqual(notices, ["read: non-text result withheld"]);
    }
    for (const mode of ["rpc", "json", "print"]) {
      assert.deepEqual(await review({ toolName: "read", toolCallId: mode, input: {},
        content: [{ type: "text", text: "fixture" }] }, {
        mode, ui: { editor: async () => { assert.fail("non-TUI result must remain withheld"); } },
      }), withheld);
    }
  } finally {
    setKeybindings(previous);
    await rm(root, { recursive: true, force: true });
  }
});
