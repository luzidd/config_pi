import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, SelectList, truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";

type Entry = { file: string; enabled: boolean };
type State = { appends: Entry[] };
const validFile = (file: string) => /^[a-z0-9][a-z0-9_-]*\.md$/.test(file);

export default function systemAppends(pi: ExtensionAPI): void {
  const base = getAgentDir();
  const promptDir = join(base, "system-appends");
  const stateDir = join(base, "system-append-state");
  const statePath = (id: string) => {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("invalid session ID");
    return join(stateDir, `${id}.json`);
  };
  function readState(path: string): State | undefined {
    let raw: string;
    try { raw = readFileSync(path, "utf8"); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || !("appends" in value) || !Array.isArray(value.appends)) throw new Error(`invalid state: ${path}`);
    const seen = new Set<string>();
    const appends: Entry[] = value.appends.map((entry: unknown) => {
      if (!entry || typeof entry !== "object" || !("file" in entry) || typeof entry.file !== "string" || !validFile(entry.file) || !("enabled" in entry) || typeof entry.enabled !== "boolean" || seen.has(entry.file)) throw new Error(`invalid append entry: ${path}`);
      seen.add(entry.file);
      return { file: entry.file, enabled: entry.enabled };
    });
    return { appends };
  }
  function save(id: string, state: State): void {
    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const dest = statePath(id);
    const tmp = `${dest}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600, flag: "wx" });
      renameSync(tmp, dest);
    } finally {
      try { unlinkSync(tmp); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
  }
  function files(): string[] {
    try { return readdirSync(promptDir).filter(validFile).sort(); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return []; }
  }
  function load(id: string, cwd: string, trusted: boolean): State {
    let state = readState(statePath(id));
    if (!state) {
      const projectDefaults = trusted ? readState(join(cwd, ".pi", "system-append-defaults.json")) : undefined;
      state = projectDefaults ?? readState(join(base, "system-append-defaults.json")) ?? { appends: [] };
      save(id, state);
    }
    for (const file of files()) if (!state.appends.some((entry) => entry.file === file)) state.appends.push({ file, enabled: false });
    return state;
  }
  const label = (entry: Entry) => `${entry.enabled ? "[x]" : "[ ]"} ${entry.file}`;
  pi.on("session_start", (event, ctx) => {
    if (event.reason !== "fork" || !event.previousSessionFile) return;
    try {
      const id = ctx.sessionManager.getSessionId();
      if (readState(statePath(id))) return;
      const header = JSON.parse(readFileSync(event.previousSessionFile, "utf8").split("\n", 1)[0] ?? "");
      if (typeof header.id !== "string") throw new Error("invalid parent session ID");
      const parent = readState(statePath(header.id));
      if (parent) save(id, parent);
    } catch (error) { ctx.ui.notify(`system-appends: ${String(error)}`, "error"); }
  });
  pi.registerCommand("system-appends", {
    description: "Toggle system appends for this session",
    getArgumentCompletions: (prefix) => ["list", ...files()].filter((name) => name.startsWith(prefix)).map((name) => ({ value: name, label: name })),
    handler: async (args, ctx) => {
      try {
        const id = ctx.sessionManager.getSessionId();
        const state = load(id, ctx.cwd, ctx.isProjectTrusted());
        const arg = args.trim();
        if (arg === "list") { ctx.ui.notify(state.appends.map(label).join("\n") || "No system appends found", "info"); return; }
        if (arg) {
          const entry = state.appends.find((item) => item.file === arg || item.file === `${arg}.md`);
          if (!entry) { ctx.ui.notify(`System append not found: ${arg}`, "warning"); return; }
          entry.enabled = !entry.enabled;
          save(id, state);
          ctx.ui.notify(`${entry.file}: ${entry.enabled ? "on" : "off"} (next message)`, "info");
          return;
        }
        if (!state.appends.length) { ctx.ui.notify("No system appends found", "warning"); return; }
        if (ctx.mode !== "tui") {
          ctx.ui.notify("The picker requires interactive mode; use /system-appends <file> instead.", "warning");
          return;
        }
        await ctx.ui.custom<void>((tui, theme, _keys, done) => {
          let list: SelectList;
          function rebuild(index: number): void {
            list = new SelectList(state.appends.map((entry) => ({ value: entry.file, label: label(entry) })), 10, {
              selectedPrefix: (text) => theme.fg("accent", text),
              selectedText: (text) => theme.fg("accent", text),
              description: (text) => theme.fg("muted", text),
              scrollInfo: (text) => theme.fg("dim", text),
              noMatch: (text) => theme.fg("warning", text),
            });
            list.setSelectedIndex(index);
            list.onCancel = () => done();
            list.onSelect = () => {
              const selected = state.appends.findIndex((entry) => entry.file === list.getSelectedItem()?.value);
              if (selected < 0) return;
              const next = state.appends.map((entry, i) => i === selected ? { ...entry, enabled: !entry.enabled } : entry);
              persist(next, selected);
            };
          }
          function persist(appends: Entry[], index: number): void {
            try {
              save(id, { appends });
              state.appends = appends;
              rebuild(index);
              tui.requestRender();
            } catch (error) {
              ctx.ui.notify(`system-appends: ${String(error)}`, "error");
            }
          }
          rebuild(0);
          return {
            capturesViewportInput: true,
            render: (width) => {
              const innerWidth = Math.max(1, width - 4);
              const padded = (text: string) => truncateToWidth(`  ${text}`, width);
              const border = theme.fg("accent", "─".repeat(Math.max(0, width)));
              return [
                border,
                padded(theme.fg("accent", "System appends")),
                "",
                ...list.render(innerWidth).map(padded),
                "",
                ...wrapTextWithAnsi(theme.fg("dim", "Enter toggle · Shift+↑/↓ reorder"), innerWidth).map(padded),
                padded(theme.fg("dim", "Esc close")),
                border,
              ];
            },
            invalidate: () => list.invalidate(),
            handleInput: (data) => {
              const up = matchesKey(data, Key.shift("up"));
              const down = matchesKey(data, Key.shift("down"));
              if (up || down) {
                const index = state.appends.findIndex((entry) => entry.file === list.getSelectedItem()?.value);
                const target = index + (up ? -1 : 1);
                if (index < 0 || target < 0 || target >= state.appends.length) return;
                const next = [...state.appends];
                [next[index], next[target]] = [next[target]!, next[index]!];
                persist(next, target);
              } else {
                list.handleInput(data);
                tui.requestRender();
              }
            },
          };
        }, { blocked: { kind: "question", message: "Configure system appends" } });
      } catch (error) { ctx.ui.notify(`system-appends: ${String(error)}`, "error"); }
    },
  });
  pi.on("before_agent_start", (event, ctx) => {
    try {
      const state = load(ctx.sessionManager.getSessionId(), ctx.cwd, ctx.isProjectTrusted());
      for (const entry of state.appends) {
        if (!entry.enabled) continue;
        try {
          const text = readFileSync(join(promptDir, entry.file), "utf8").trim();
          if (text) event.systemPromptOptions.sections[`system-append-${entry.file.slice(0, -3)}`] = text;
        } catch (error) { ctx.ui.notify(`system-appends: cannot read ${entry.file}: ${String(error)}`, "warning"); }
      }
    } catch (error) { ctx.ui.notify(`system-appends: ${String(error)}`, "error"); }
  });
}
