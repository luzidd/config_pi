import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { renderContext } from "./debugdump/render.ts";
import { copyToClipboard, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function debugDump(pi: ExtensionAPI, copy: (text: string) => Promise<void> = copyToClipboard): void {
  let contextSnapshot: string | undefined;
  let requestSnapshot: string | undefined;

  // Capture the latest request in memory; retrieve the complete session branch
  // only when a dump is requested, after the current assistant turn has ended.
  pi.on("context_with_system", (event) => {
    try {
      contextSnapshot = JSON.stringify(event.messages, null, 2);
    } catch {
      contextSnapshot = undefined;
    }
  });
  pi.on("before_provider_request", (event) => {
    try {
      requestSnapshot = JSON.stringify(event.payload, null, 2);
    } catch {
      requestSnapshot = undefined;
    }
  });

  // Pi fires session_start on /new, /resume, /fork, and /reload. Do not expose
  // snapshots from a previous session through a newly opened session.
  pi.on("session_start", () => {
    contextSnapshot = undefined;
    requestSnapshot = undefined;
  });
  pi.on("session_shutdown", () => {
    contextSnapshot = undefined;
    requestSnapshot = undefined;
  });

  for (const [command, description] of [
    ["dump-context", "Show readable last model input with resolved system prompt sections"],
    ["dump-session", "Dump JSON of the full active session branch with the last model-bound context"],
    ["dump-request", "Dump the full active session branch with the last provider request"],
  ] as const) {
    pi.registerCommand(command, {
      description,
      handler: async (args, ctx) => {
        await ctx.waitForIdle();
        const snapshot = command === "dump-request" ? requestSnapshot : contextSnapshot;
        if (command !== "dump-session" && snapshot === undefined) {
          ctx.ui.notify(command === "dump-request"
            ? "No provider request captured in this session yet."
            : "No model input captured in this session yet. Send a message first.", "warning");
          return;
        }

        let dump: string;
        try {
          const transcript = ctx.sessionManager.getBranch();
          if (command === "dump-session" && snapshot === undefined && transcript.length === 0) {
            ctx.ui.notify("No context or transcript captured in this session yet.", "warning");
            return;
          }
          const currentSystemPrompt = ctx.getSystemPrompt();
          dump = command === "dump-context"
            ? renderContext(JSON.parse(snapshot!))
            : JSON.stringify(command === "dump-session"
              ? { modelBoundContext: snapshot === undefined ? null : JSON.parse(snapshot), currentSystemPrompt, transcript }
              : { providerRequest: JSON.parse(snapshot ?? "null"), currentSystemPrompt, transcript }, null, 2);
        } catch (error) {
          ctx.ui.notify(`Could not collect ${command}: ${error instanceof Error ? error.message : String(error)}`, "error");
          return;
        }
        const requested = args.trim();
        if (!requested) {
          try {
            await copy(dump);
            ctx.ui.notify(`Copied ${command} to the clipboard (sensitive content)`, "info");
          } catch (error) {
            ctx.ui.notify(`Could not copy ${command}: ${error instanceof Error ? error.message : String(error)}`, "error");
          }
          return;
        }
        try {
          // Explicit paths are relative to the current cwd. Never overwrite
          // existing files; these dumps may include secrets and tool results.
          const target = requested === "~"
            ? homedir()
            : requested.startsWith("~/") ? join(homedir(), requested.slice(2)) : requested;
          const path = resolve(ctx.cwd, target);
          await writeFile(path, `${dump}\n`, { mode: 0o600, flag: "wx" });
          ctx.ui.notify(`Saved ${command} to ${path} (sensitive; delete when done)`, "info");
        } catch (error) {
          ctx.ui.notify(`Could not save ${command}: ${error instanceof Error ? error.message : String(error)}`, "error");
        }
      },
    });
  }
}
