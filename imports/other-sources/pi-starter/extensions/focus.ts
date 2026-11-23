import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// A small UI-only extension: /focus <task> shows the task above the editor.
// /focus clears it. It adds no model-facing tools or prompt text.
export default function (pi: ExtensionAPI) {
  pi.registerCommand("focus", {
    description: "Set or clear a one-line task reminder above the editor",
    handler: async (args, ctx) => {
      if (ctx.mode !== "tui") return;
      const value = args.trim().replace(/\s+/g, " ").slice(0, 160);
      ctx.ui.setWidget("focus", value ? [`Focus: ${value}`] : undefined, {
        placement: "aboveEditor",
      });
    },
  });
}
