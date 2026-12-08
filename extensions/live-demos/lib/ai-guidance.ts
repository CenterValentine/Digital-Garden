/**
 * What an AI is told about working on a Live Demo — ONE source (plan §14.7).
 *
 * The MCP server instructions, the "How to work on this demo" block in tool
 * results and (L2c) the Claude Code skill all come from here, so "desktop
 * always preferred" can't say different things in different places. The
 * guidance lives in TOOL RESULTS as well as the instructions because that is
 * where the AI decides what to do next (harness over prompt).
 *
 * Pure — no Prisma, no React. Pinned by `pnpm demos:tools:check`.
 */

/**
 * Do demos appear in the Mac's Finder location yet? L2b turns this on (plan
 * §14.4). Until then a desktop AI uses the same tools as a phone, and the
 * guidance must not claim a local folder exists.
 */
export const DEMOS_SYNC_TO_FINDER = true;

const DESKTOP_FIRST = DEMOS_SYNC_TO_FINDER
  ? "Always work on the user's DESKTOP when you can run commands there: edit the demo's local files (the Digital Garden app keeps them in Finder), use your own tools to run and test them, and let them sync. Use the garden_demo_* tools when you can't reach the desktop (a phone, a web chat): "
  : "Work on demos with the garden_demo_* tools (desktop-folder sync for demos is coming; until then these tools are the way in from anywhere): ";

/**
 * WHEN to make a demo — the routing rule. An AI asked to "mock up a website"
 * once wrote the page as a code item, then uploaded it as an .html file, and
 * finally tried to host it elsewhere (2026-12-07, ChatGPT on a tool list
 * cached from before the demo tools existed). Every surface that could take
 * a web page says this, in these words.
 */
export const DEMO_ROUTING_RULE =
  "When the user asks for a website, web page, landing page, mockup, prototype or anything to view in a browser or show a client, build it as a Live Demo: garden_demo_create (in the folder where they keep such work), then garden_demo_write its files. The demo holds the site's code — never write it as a code item, upload it as an .html file, or host it anywhere else. The user previews the draft in the garden; publish (garden_demo_publish) when they ask.";

/** The paragraph appended to the MCP server instructions. */
export const DEMO_SERVER_INSTRUCTIONS = `Live Demos (content type "demo") are websites kept in the garden and published at their own address. ${DEMO_ROUTING_RULE} ${DESKTOP_FIRST}garden_demo_files to see the site, garden_demo_read / garden_demo_search, garden_demo_edit for exact-text patches (read first; pass the updatedAt you read), garden_demo_write for new or whole files, garden_demo_delete, garden_demo_render to SEE the draft (screenshot, console errors, failed requests) after changes — garden_demo_check is the quick browser-free check — and garden_demo_publish to publish, unpublish, extend or check status. garden_demo_create starts a new demo. Never put API keys in a demo's files: anyone can read a published site, and publishing refuses files that contain them.`;

export interface DemoGuidanceInput {
  demoId: string;
  /** Whether a build step is involved (toolchain mode, L2c). Build-free until then. */
  toolchain?: boolean;
}

/** The block a demo's tool results end with: how to work on THIS demo, desktop first. */
export function demoWorkflowGuidance(input: DemoGuidanceInput): string {
  const lines = ["How to work on this demo:"];
  if (DEMOS_SYNC_TO_FINDER) {
    lines.push(
      "- If you can run commands on the user's desktop, work there: edit the demo's files in its local folder (the Digital Garden app syncs them through Finder), run and test with your own tools, then publish.",
    );
  }
  lines.push(
    "- " + (DEMOS_SYNC_TO_FINDER ? "Otherwise use these tools" : "Use these tools") + ": garden_demo_read / garden_demo_search → garden_demo_edit (exact text, with the updatedAt you read) or garden_demo_write → garden_demo_render to check the draft → garden_demo_publish.",
  );
  if (input.toolchain) {
    lines.push(
      "- This demo has a build step: on a desktop run the build and publish its output with the Digital Garden helper (`garden publish-demo " +
        input.demoId +
        " ./dist`).",
    );
  } else {
    lines.push("- This demo is build-free: its files are published exactly as they are (HTML, CSS and JavaScript, with libraries from CDNs).");
  }
  lines.push("- Changes go to the DRAFT; the public address only changes when you publish. The draft has no shareable address: never give the public address as \"the draft\".");
  return lines.join("\n");
}

/**
 * How a result names a demo's address. The PUBLIC address serves only a
 * published release; a draft has no shareable address. An AI once told the
 * owner the public address was "the draft address" and they got "This
 * preview isn't available" — so every result words it by state, from here.
 */
export function describeDemoAddress(status: string, url: string): string {
  if (!url) return "No demo address is configured on this server.";
  const draftNote =
    "The draft (unpublished changes) has no shareable address: the user sees it by opening the demo in the garden; you see it with garden_demo_render.";
  if (status === "live") {
    return `Live at ${url} — it serves the last PUBLISHED release; draft changes appear there only after you publish again. ${draftNote}`;
  }
  if (status === "expired") return `Expired: ${url} shows "This preview has ended" until the expiry is extended (garden_demo_publish extend). ${draftNote}`;
  if (status === "paused") return `Paused: ${url} shows "This preview is paused" until it is resumed. ${draftNote}`;
  return `Not published yet: ${url} will show "This preview isn't available" until you publish (garden_demo_publish). Don't call it the draft address. ${draftNote}`;
}

/**
 * Is this write a web page? (garden_write_code / garden_upload_file outside
 * a demo.) Language, file name, MIME type, or a document that starts like one.
 */
export function looksLikeWebPage(input: { language?: string; filename?: string; mimeType?: string; text?: string }): boolean {
  if (input.language && /^(html?|xhtml)$/i.test(input.language.trim())) return true;
  if (input.filename && /\.(html?|xhtml)$/i.test(input.filename.trim())) return true;
  if (input.mimeType && /^(text\/html|application\/xhtml\+xml)\b/i.test(input.mimeType.trim())) return true;
  return Boolean(input.text && /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html[\s>])/i.test(input.text));
}

/**
 * Opens the RESULT of a web page written outside a demo. Results are live
 * even when a client's cached tool list and descriptions are stale, so this
 * is the one place that reaches every AI — including one that can't see
 * garden_demo_create, which is told why and what to ask the user.
 */
export const WEB_PAGE_OUTSIDE_DEMO_NOTICE =
  "This is a web page, and it was saved as a plain item, outside a Live Demo. " +
  DEMO_ROUTING_RULE +
  " If garden_demo_create isn't in your tool list, your MCP client is using an out-of-date list of this server's tools: tell the user to refresh the Digital Garden connector (ChatGPT: Settings → Connectors → Digital Garden → Refresh; Claude: reconnect it) and start a new chat — don't work around it.";
