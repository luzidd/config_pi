import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const WITHHELD = "[Tool result withheld by the user before model access]";

export default function (pi: ExtensionAPI) {
  // Pi may run sibling tool calls in parallel. Show one review dialog at a time.
  let previous: Promise<void> = Promise.resolve();

  pi.on("tool_result", (event, ctx) => {
    const review = previous.then(async () => {
      try {
        // A text editor cannot safely preview image/binary blocks.
        if (event.content.some((block) => block.type !== "text")) {
          ctx.ui.notify(`${event.toolName}: non-text result withheld`, "warning");
          return { content: [{ type: "text" as const, text: WITHHELD }], details: {}, isError: true };
        }

        // Print/JSON modes have no review UI. RPC clients may not implement it.
        if (ctx.mode !== "tui") {
          return { content: [{ type: "text" as const, text: WITHHELD }], details: {}, isError: true };
        }

        const original = event.content.map((block) => block.type === "text" ? block.text : "").join("\n");
        const edited = await ctx.ui.editor(`Review ${event.toolName} result; submit to release, cancel to withhold`, original);

        if (edited === undefined || edited.length === 0) {
          return { content: [{ type: "text" as const, text: WITHHELD }], details: {}, isError: true };
        }

        // Clear structured details too: they can contain paths or raw output.
        return {
          content: [{ type: "text" as const, text: edited }],
          details: {},
          isError: event.isError,
        };
      } catch {
        // An inaccessible or failed review UI must never release raw output.
        return { content: [{ type: "text" as const, text: WITHHELD }], details: {}, isError: true };
      }
    });

    previous = review.then(() => {}, () => {});
    return review;
  });
}
