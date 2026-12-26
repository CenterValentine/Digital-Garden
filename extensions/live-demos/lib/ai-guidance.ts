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

import { DEPENDENCY_RULES_TEXT } from "./deps";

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

/**
 * How a demo gets a backend (L3) — the same sentence in the server text, the
 * tool results and the skill. Pages call actions by name; the actions file
 * says what each may do, and only databases INSIDE the demo can be used.
 */
export const DEMO_BACKEND_GUIDANCE =
  'A demo\'s pages can save and read data through the garden: put the data in a database INSIDE the demo (garden_demo_data op create), declare actions in garden.actions.json at the site root — {"actions": {"lead-form": {"kind": "db.insert", "database": "Leads", "fields": ["Name", "Email"]}, "quotes": {"kind": "db.read", "database": "Quotes", "view": "Approved", "fields": ["Quote", "Author"]}}} — and call them from the page: <script src="/_dg/sdk.js"></script> then await dg.call("lead-form", {Name, Email}) or const {rows} = await dg.call("quotes"); dg.track("event-name") records a custom event. garden_demo_data op list shows how the file resolves; a published release keeps the actions it was published with. Never call a third-party API with a secret from a page.';

/**
 * Outbound and inbound (L4, §15): email, workflows, vendor test accounts and
 * signed webhooks. Recipients, hosts and secrets live in the file and the
 * demo's .env, never in a page.
 */
export const DEMO_OUTBOUND_GUIDANCE =
  'More action kinds in garden.actions.json, each with typed "input" (text, longText, email, url, number, boolean, or a list of choices; "?" = optional): "email" sends to fixed recipients — {"kind": "email", "to": ["sales@acme.test"], "subject": "Lead: {name}", "input": {"name": "text", "email": "email"}, "replyTo": "email"} (a visitor-chosen "toInput" needs "allowDomains"); "workflow" runs a workflow item INSIDE the demo — {"kind": "workflow", "workflow": "Signup flow", "input": {...}}; "vendor" calls Stripe, HubSpot or Intercom in a TEST account — {"kind": "vendor", "profile": "stripe", "secret": "STRIPE_KEY", "method": "POST", "path": "/v1/customers", "input": {...}, "body": {...}, "response": ["id"]}. "secret" is the NAME of an entry in the demo\'s .env item (create one inside the demo; live keys are refused). Inbound webhooks: "hooks": {"payments": {"verifier": "stripe", "secret": "STRIPE_WEBHOOK_SECRET", "database": "Payments", "fields": {"Event": "type"}}} receives signed events at /_dg/hooks/payments on the demo\'s address.';

/** The demo assistant (L5, §7): one "ai" action per demo, a charter note, read-only tools. */
export const DEMO_ASSISTANT_GUIDANCE =
  'A demo can have ONE chat assistant: {"kind": "ai", "charter": "Assistant", "tools": ["quotes"], "dailyBudgetUsd": 1} in garden.actions.json. "charter" names a NOTE inside the demo (create it, then write who the assistant is, what it knows and what it must not discuss); "tools" may list only this file\'s db.read actions or vendor actions with "method": "GET" — the assistant can read, never write or send. Visitors chat with it ON the demo page; there is no built-in chat window, so design the chat UI yourself to fit the demo (a panel, a bubble, a full page — your choice). The page talks to the assistant with dg.chat("assistant", text, { into: element }), which streams the reply into that element as formatted, safe HTML (markdown → lists, bold, code, tables, links; images and raw HTML are dropped); or pass { onText: (soFar) => … } to handle the raw text yourself, and dg.format(text) gives the same safe HTML for any text. Formatting is optional. dg.chat resolves with { reply, conversation, resting }; dg.chat.reset("assistant") starts over. A resting reply (budget used up, assistants switched off, no model chosen) is normal: show it like any reply. The owner picks the model (Settings → AI → Feature Routing → Live Demo Assistant), switches assistants on in Admin → Live Demos, and can read visitors\' chats in the demo\'s Live Demo panel; nothing is added to the demo\'s files.';

/**
 * The paragraph appended to the MCP server instructions: when to make a demo,
 * where to work, and what must never happen. Every chat pays for these words,
 * demo or not, so the how-to (backend, email, webhooks, assistant, packages)
 * is NOT here: `demoWorkflowGuidance` puts it in the demo tools' results,
 * where an AI working on a demo reads it.
 */
export const DEMO_SERVER_INSTRUCTIONS = `Live Demos (content type "demo") are websites kept in the garden and published at their own address. ${DEMO_ROUTING_RULE} ${DESKTOP_FIRST}read with garden_demo_files, garden_demo_read and garden_demo_search, change with garden_demo_edit or garden_demo_write, and look at the draft with garden_demo_render before garden_demo_publish. A demo with a build step (toolchain mode) is built on the desktop and published with the \`garden\` command; only when no desktop is available, garden_demo_run runs it in a paid cloud workspace. Never put API keys in a demo's files: anyone can read a published site. Demos can also save data, send email, receive webhooks, call vendor test accounts and have a chat assistant, using approved packages only: before building any of that, call garden_demo_files on the demo, whose result explains how.`;

export interface DemoGuidanceInput {
  demoId: string;
  /** Whether a build step is involved (toolchain mode, L2c). */
  toolchain?: boolean;
  buildCommand?: string;
  outputDir?: string;
}

/**
 * The ONE line that builds and publishes a toolchain demo from the Mac —
 * shown on the draft's "No build yet" page and in the steps below. The
 * folder comes from `garden locate --path` (Finder's location for the demo),
 * captured first so a failed locate stops the line instead of building in the
 * wrong folder.
 */
export function toolchainPublishCommand(input: DemoGuidanceInput): string {
  const build = input.buildCommand || "npm run build";
  const out = input.outputDir || "dist";
  return `dir="$(garden locate ${input.demoId} --path)" && cd "$dir" && npm install && ${build} && garden publish-demo ${input.demoId} ./${out}`;
}

/** The desktop steps for a toolchain demo — the `garden` CLI the Desktop app installs (§14.7). */
export function toolchainDesktopSteps(input: DemoGuidanceInput): string[] {
  const build = input.buildCommand || "npm run build";
  const out = input.outputDir || "dist";
  return [
    "`garden status` — is the Digital Garden app linked on this Mac?",
    `\`garden locate ${input.demoId} --path\` — the demo's local folder (Finder keeps it downloaded); \`cd\` into it`,
    `in that folder: \`npm install\` once, then \`${build}\``,
    `\`garden publish-demo ${input.demoId} ./${out}\` — publishes the build as a new release`,
    `all in one line: \`${toolchainPublishCommand(input)}\``,
  ];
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
      `- This demo has a BUILD step (toolchain mode): its files are source, and the address serves a build of them. On a desktop: ${toolchainDesktopSteps(input).join(" → ")}.`,
      `- No desktop (a phone, a web chat): garden_demo_run runs commands in a cloud workspace (paid; it pauses when idle) — e.g. {command: "npm install"}, then {command: "${input.buildCommand || "npm run build"}", publish: true} to build and publish, or {serve: true} to preview the running dev server in the garden.`,
    );
  } else {
    lines.push("- This demo is build-free: its files are published exactly as they are (HTML, CSS and JavaScript, with libraries from CDNs). If you add a package.json with a build script, switch on toolchain mode (garden_demo_publish action \"toolchain\").");
  }
  lines.push("- Changes go to the DRAFT; the public address only changes when you publish. The draft has no shareable address: never give the public address as \"the draft\".");
  lines.push(`- Backend: ${DEMO_BACKEND_GUIDANCE}`);
  lines.push(`- Outbound and webhooks: ${DEMO_OUTBOUND_GUIDANCE}`);
  lines.push(`- Assistant: ${DEMO_ASSISTANT_GUIDANCE}`);
  lines.push(`- ${DEPENDENCY_RULES_TEXT}`);
  return lines.join("\n");
}

/**
 * Why publishing a toolchain demo's source tree is refused, and what to do
 * instead — the publish tool, the web Publish button and the skill all say it.
 */
export function toolchainPublishRefusal(input: DemoGuidanceInput): string {
  return (
    "This demo has a build step (toolchain mode), so its source files can't be published as they are: publish a BUILD. " +
    `On a desktop: ${toolchainDesktopSteps(input).join(" → ")}. ` +
    `Without a desktop: garden_demo_run {command: "${input.buildCommand || "npm run build"}", publish: true}.`
  );
}

/**
 * The Claude Code skill the Desktop app installs with the Digital Garden
 * plugin (§14.7). Generated from the same sentences as the server text and
 * the tool results; `pnpm demos:guidance:check` fails when the committed
 * copy drifts.
 */
export function claudeCodeSkillMarkdown(): string {
  const example: DemoGuidanceInput = { demoId: "<demo-id>", toolchain: true };
  return [
    "---",
    "name: live-demos",
    "description: Build, preview and publish Digital Garden Live Demos (websites kept in the garden). Use when the user asks for a website, landing page, mockup or prototype, or mentions a Live Demo.",
    "---",
    "",
    "# Live Demos",
    "",
    "<!-- Generated by `pnpm demos:guidance` from extensions/live-demos/lib/ai-guidance.ts. Do not edit by hand. -->",
    "",
    DEMO_ROUTING_RULE,
    "",
    "## On this Mac, work locally",
    "",
    "You run on the user's desktop, so work in the demo's local folder: the Digital Garden app keeps demos in Finder and syncs every save. Run, build and test with your own tools; you never need the cloud workspace (`garden_demo_run`).",
    "",
    '- Find a demo: `garden_search` with types ["demo"] (the Digital Garden MCP server).',
    "- Its folder: `garden locate <demo-id>` prints the path.",
    '- Build-free demos publish their files as they are: `garden_demo_publish` (action "publish").',
    "",
    "## Demos with a build step (toolchain mode)",
    "",
    ...toolchainDesktopSteps(example).map((step, i) => `${i + 1}. ${step}`),
    "",
    "Build output (`dist/`, `build/`, `out/`) and `node_modules` stay on the Mac; only source syncs to the garden.",
    "",
    "## Giving a demo a backend",
    "",
    DEMO_BACKEND_GUIDANCE,
    "",
    DEMO_OUTBOUND_GUIDANCE,
    "",
    "## A chat assistant",
    "",
    DEMO_ASSISTANT_GUIDANCE,
    "",
    "## Dependencies",
    "",
    DEPENDENCY_RULES_TEXT,
    "",
    "## Checking your work",
    "",
    "Run the dev server yourself and look at it (or `garden_demo_render` for the garden's draft). Changes reach the public address only when you publish.",
    "",
  ].join("\n");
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
  " If garden_demo_create isn't in your tool list, either this connection was not granted Live Demos (the user can reconnect it, or make a token on Settings → MCP, with that ticked) or your MCP client's tool list is out of date: tell the user to refresh the Digital Garden connector (ChatGPT: Settings → Connectors → Digital Garden → Refresh; Claude: reconnect it) and start a new chat — don't work around it.";
