/**
 * Agent-readable sites gate (MCP-APPS-PLAN §8, D9, D21): a published site tells
 * search engines and AI what it allows, and gives AI readers Markdown. Run:
 *
 *   pnpm agent-readable:check          (AGENT_READABLE_ROOT=<copy> to mutation-test)
 *
 * Properties no type checker sees:
 *   1. THE DEFAULTS ARE THE DECISION. Search on, AI answers on, AI training off.
 *      A missing or non-boolean stored value takes its default, never "allowed".
 *   2. robots.txt SAYS WHAT THE TOGGLES SAY. Each named crawler follows the signal
 *      it answers to (answering bots vs training bots are different crawlers), the
 *      generic group follows `search`, per-path overrides add lines only where they
 *      differ, and nothing a request carries can add a directive.
 *   3. llms.txt AND THE SITEMAP LINK TO WHAT IS PUBLISHED, one line per page, XML-safe.
 *   4. THE MARKDOWN A READER GETS NEVER CONTAINS WHAT THE PAGE HIDES: private text and
 *      blocks, comment anchors, Note Window ids, chats, and never a `dg-block` fence.
 *   5. THE SEAM IS SHARED. The HTML render and the Markdown alternate both go through
 *      `publicSafeBody`; the routes serve published items of THIS host's site only.
 *   6. THE OWNER CAN CHANGE IT, WITH AN (i) ON EVERY CHOICE: schema, defaults, store,
 *      settings UI.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { JSONContent } from "@tiptap/core";
import {
  DEFAULT_CRAWLER_SIGNALS,
  MAX_OVERRIDE_PATH_CHARS,
  MAX_PATH_OVERRIDES,
  NAMED_CRAWLERS,
  buildLlmsTxt,
  buildPlatformRobotsTxt,
  buildRobotsTxt,
  buildSitemapXml,
  contentSignalLine,
  markdownPathFor,
  normalizeOverrides,
  normalizeSignals,
  publishedMarkdown,
  safeOrigin,
  withoutRoundTripFences,
  type CrawlerSignals,
} from "@/lib/domain/publishing/agent-readable";
import { publicSafeBody } from "@/lib/domain/content/public-safe-body";

const ROOT = process.env.AGENT_READABLE_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}
const throws = (fn: () => unknown) => {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
};

const ORIGIN = "https://garden.example";

// ── 1. Defaults ─────────────────────────────────────────────────────────────
check(
  DEFAULT_CRAWLER_SIGNALS.search === true && DEFAULT_CRAWLER_SIGNALS.aiInput === true && DEFAULT_CRAWLER_SIGNALS.aiTrain === false,
  "defaults: search on, AI answers on, AI training off",
);
check(JSON.stringify(normalizeSignals(undefined)) === JSON.stringify(DEFAULT_CRAWLER_SIGNALS), "no stored value → the defaults");
check(JSON.stringify(normalizeSignals({ aiTrain: "yes", search: 1 })) === JSON.stringify(DEFAULT_CRAWLER_SIGNALS), "non-boolean stored values take their defaults, never 'allowed'");
check(normalizeSignals({ aiTrain: true }).aiTrain === true && normalizeSignals({ aiTrain: true }).search === true, "a stored toggle changes only itself");
check(normalizeSignals({ search: false }).search === false, "a stored 'off' is honoured");

// ── 2. robots.txt ───────────────────────────────────────────────────────────
const group = (txt: string, agent: string): string => {
  const m = new RegExp(`User-agent: ${agent}\\n((?:(?!User-agent:)[^\\n]*\\n?)*)`).exec(txt);
  return m?.[1] ?? "";
};
const robots = (signals: CrawlerSignals, overrides?: Parameters<typeof buildRobotsTxt>[0]["overrides"]) =>
  buildRobotsTxt({ origin: ORIGIN, signals, overrides });

const byDefault = robots(DEFAULT_CRAWLER_SIGNALS);
check(byDefault.includes("Content-Signal: search=yes, ai-input=yes, ai-train=no"), "default robots.txt carries the Content-Signal line");
check(contentSignalLine({ search: false, aiInput: true, aiTrain: true }) === "Content-Signal: search=no, ai-input=yes, ai-train=yes", "the Content-Signal line follows the toggles");
check(byDefault.includes(`Sitemap: ${ORIGIN}/sitemap.xml`), "robots.txt names the sitemap on the request's origin");
check(NAMED_CRAWLERS.length >= 10, `named crawlers are listed (${NAMED_CRAWLERS.length})`);
for (const crawler of NAMED_CRAWLERS) {
  const expectAllowed = DEFAULT_CRAWLER_SIGNALS[crawler.signal];
  const lines = group(byDefault, crawler.agent);
  check(lines.startsWith(expectAllowed ? "Allow: /" : "Disallow: /"), `default: ${crawler.agent} (${crawler.signal}) is ${expectAllowed ? "allowed" : "blocked"}`);
}
check(group(byDefault, "GPTBot").startsWith("Disallow: /") && group(byDefault, "ClaudeBot").startsWith("Disallow: /"), "default: the training crawlers are blocked");
check(group(byDefault, "ChatGPT-User").startsWith("Allow: /") && group(byDefault, "Claude-User").startsWith("Allow: /"), "default: the answering crawlers are allowed");
check(/\nAllow: \/\n/.test(group(byDefault, "\\*")) && !/\nDisallow: \/\n/.test(group(byDefault, "\\*")), "default: the generic group allows");

const trainOn = robots({ ...DEFAULT_CRAWLER_SIGNALS, aiTrain: true });
check(group(trainOn, "GPTBot").startsWith("Allow: /") && trainOn.includes("ai-train=yes"), "AI training on → the training crawlers are allowed");
const answersOff = robots({ ...DEFAULT_CRAWLER_SIGNALS, aiInput: false });
check(group(answersOff, "ChatGPT-User").startsWith("Disallow: /") && group(answersOff, "Claude-User").startsWith("Disallow: /"), "AI answers off → the answering crawlers are blocked");
check(group(answersOff, "OAI-SearchBot").startsWith("Allow: /"), "AI answers off leaves the search crawlers alone");
const searchOff = robots({ ...DEFAULT_CRAWLER_SIGNALS, search: false });
check(/\nDisallow: \/\n/.test(group(searchOff, "\\*")) && !/\nAllow: \/\n/.test(group(searchOff, "\\*")) && group(searchOff, "OAI-SearchBot").startsWith("Disallow: /"), "search off → the generic group and the AI search crawlers are blocked");

const withOverride = robots(DEFAULT_CRAWLER_SIGNALS, [
  { path: "/drafts/", signals: { search: false } },
  { path: "/writing/", signals: { search: true } },
  { path: "/x\nDisallow: /", signals: { search: false } },
]);
check(group(withOverride, "\\*").includes("Disallow: /drafts/"), "an override that changes a signal adds its path line");
check(!group(withOverride, "\\*").includes("/writing/"), "an override equal to the site's stance adds nothing");
check(!/Disallow: \/\s*\n\s*Disallow: \/\n/.test(withOverride) && !withOverride.includes("/x\n"), "an override path can't smuggle in a directive");
check(group(withOverride, "GPTBot").startsWith("Disallow: /") && !group(withOverride, "GPTBot").includes("/drafts/"), "an override on `search` doesn't touch a crawler that answers to training");
check(throws(() => safeOrigin("javascript:alert(1)")) && throws(() => safeOrigin("not a url")), "safeOrigin refuses anything that isn't an http(s) origin");
check(safeOrigin("https://garden.example/some/path?x=1") === ORIGIN, "safeOrigin keeps only the origin");
check(throws(() => buildRobotsTxt({ origin: "https://garden.example\nUser-agent: evil", signals: DEFAULT_CRAWLER_SIGNALS })), "a hostile origin is refused, so it can't add a directive");
check(throws(() => buildSitemapXml({ origin: "javascript:alert(1)", pages: [] })) && throws(() => buildLlmsTxt({ origin: "not a url", siteTitle: "x", pages: [] })), "the sitemap and llms.txt refuse a hostile origin too");
const platform = buildPlatformRobotsTxt();
check(/Disallow: \/content/.test(platform) && /Disallow: \/settings/.test(platform) && /Disallow: \/api\//.test(platform), "the app host keeps crawlers out of the IDE, settings and API");

// ── 3. llms.txt and the sitemap ─────────────────────────────────────────────
const pages = [
  { path: "/writing/hello", title: "Hello [world]", summary: "First line.\nSecond line.", section: "Writing", updatedAt: new Date("2026-12-01T00:00:00Z") },
  { path: "/writing/a&b", title: "A & B", section: "Writing" },
  { path: "/notes/one", title: "One", section: "Notes" },
];
const llms = buildLlmsTxt({ origin: ORIGIN, siteTitle: "Field Notes", description: "Notes\nfrom the field.", pages });
check(llms.startsWith("# Field Notes\n\n> Notes from the field.\n"), "llms.txt opens with the site's title and one-line description");
check(llms.includes("## Writing") && llms.includes("## Notes"), "llms.txt groups pages by section");
check(llms.includes(`- [Hello world](${ORIGIN}/writing/hello.md): First line. Second line.`), "llms.txt links each page to its Markdown, summary on one line");
check(llms.split("\n").filter((l) => l.startsWith("- [")).length === pages.length, "llms.txt lists every page exactly once");
check(markdownPathFor("/writing/hello/") === "/writing/hello.md", "markdownPathFor appends .md to the page path");
const sitemap = buildSitemapXml({ origin: ORIGIN, pages });
check(sitemap.includes("<loc>https://garden.example/writing/a&amp;b</loc>"), "the sitemap escapes XML");
check(sitemap.includes("<lastmod>2026-12-01T00:00:00.000Z</lastmod>"), "the sitemap carries lastmod");
check((sitemap.match(/<url>/g) ?? []).length === pages.length, "the sitemap lists every page");

// ── 4. The Markdown a reader gets ───────────────────────────────────────────
const t = (text: string, marks?: JSONContent["marks"]): JSONContent => ({ type: "text", text, ...(marks ? { marks } : {}) });
const p = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const body: JSONContent = {
  type: "doc",
  content: [
    { type: "heading", attrs: { level: 2 }, content: [t("Intro")] },
    p(t("Public words. "), t("SECRET-INLINE", [{ type: "privateText" }]), t(" "), t("anchored", [{ type: "comment", attrs: { commentId: "c-1" } }])),
    { type: "privateBlock", content: [p(t("SECRET-BLOCK"))] },
    { type: "noteWindow", attrs: { targetTitle: "Public Title", targetId: "TARGET-ID-LEAK", blockId: "BLOCK-ID-LEAK" } },
    { type: "promptInput", attrs: { conversationId: "CHAT-ID-LEAK", chatTitle: "CHAT-TITLE-LEAK", prompt: "UNSENT-DRAFT-LEAK", blockId: "CHAT-BLOCK-LEAK" } },
    { type: "columns", content: [{ type: "column", content: [{ type: "promptInput", attrs: { conversationId: "CHAT-ID-LEAK", response: "A saved answer." } }] }] },
    { type: "excalidrawBlock", attrs: { data: "DRAWING-DATA" } },
    { type: "columns", content: [{ type: "column", content: [p(t("Inside a column."))] }] },
    p({ type: "wikiLink", attrs: { targetTitle: "Linked Note", alias: "the alias", targetId: "WIKI-ID-LEAK" } }, t(" end.")),
  ],
};
const md = publishedMarkdown({ title: "My Post", bodyJson: body });
check(md.startsWith("# My Post\n\n"), "the Markdown opens with the page title");
check(md.includes("Intro") && md.includes("Public words."), "public prose is kept");
check(!md.includes("SECRET-INLINE") && !md.includes("SECRET-BLOCK"), "private text and private blocks never reach the Markdown");
check(!md.includes("c-1") && md.includes("anchored"), "comment anchors are stripped and the passage kept");
check(!md.includes("TARGET-ID-LEAK") && !md.includes("BLOCK-ID-LEAK"), "a Note Window's ids never reach the Markdown");
const safeBody = JSON.stringify(publicSafeBody(body));
check(!/CHAT-ID-LEAK|CHAT-TITLE-LEAK|UNSENT-DRAFT-LEAK|CHAT-BLOCK-LEAK/.test(md + safeBody), "a chat block's conversation, title and unsent draft never leave the author, nested or not");
check(safeBody.includes("A saved answer."), "a chat block's saved answer is still published");
check(!md.includes("DRAWING-DATA") && !md.includes("excalidraw"), "a block with no text is dropped, not dumped");
check(md.includes("Inside a column."), "a container block keeps its text");
check(md.includes("the alias") && !md.includes("WIKI-ID-LEAK"), "a wiki link becomes its label, never its target id");
check(!md.includes("dg-block"), "no dg-block fence ever reaches a reader");
check(withoutRoundTripFences("a\n\n```dg-block\nQUJD\n```\n\n\n\nb") === "a\n\nb", "a round-trip fence is dropped from reader Markdown");
const before = JSON.stringify(body);
publishedMarkdown({ title: "x", bodyJson: body });
check(JSON.stringify(body) === before, "the source document is never mutated");

// ── 5. The seam is shared; the routes stay inside the site ──────────────────
const seam = read("lib/domain/content/public-safe-body.ts");
check(/stripPrivateContent\(/.test(seam) && /stripCommentMarks\(/.test(seam) && /publicSafeNoteWindows\(/.test(seam), "the shared body seam strips private content, comment anchors and Note Window ids");
const html = read("components/public/TipTapContent.tsx");
check(/publicSafeBody\(bodyJson\)/.test(html) && !/stripPrivateContent\(/.test(html), "the HTML render goes through the shared body seam, with no private chain of its own");
check(/publicSafeBody\(/.test(read("lib/domain/publishing/agent-readable.ts")), "the Markdown alternate goes through the shared body seam");
const mdRoute = read("app/api/public/markdown/[...path]/route.ts");
check(/siteForRequest\(\)/.test(mdRoute) && /resolvePublicItem\(site\.tenantId/.test(mdRoute), "the Markdown route resolves this host's site and looks the item up inside it");
check(/state !== "published"/.test(mdRoute) && /deletedAt/.test(mdRoute), "the Markdown route serves published, undeleted items only");
check(/publishedRevision/.test(mdRoute) && !/workingRevision/.test(mdRoute), "the Markdown route reads the PUBLISHED revision, never the working draft");
check(/publishedMarkdown\(/.test(mdRoute), "the Markdown route renders through publishedMarkdown");
for (const [file, builder] of [
  ["app/robots.txt/route.ts", "buildRobotsTxt("],
  ["app/llms.txt/route.ts", "buildLlmsTxt("],
  ["app/sitemap.xml/route.ts", "buildSitemapXml("],
] as const) {
  const src = read(file);
  check(src.includes(builder) && /siteForRequest\(\)/.test(src), `${file} serves ${builder}) for this host's site`);
}
// A host that serves no published site gets nothing of another site's.
// Stored per-path overrides become only what is safe to write into robots.txt.
const stored = normalizeOverrides([
  { path: "/drafts", search: false },
  { path: "/drafts", aiInput: false },
  { path: "no-slash", search: false },
  { path: "/has space", search: false },
  { path: "/line\nbreak", search: false },
  { path: "/empty" },
  { path: "/strings", search: "no", aiTrain: 1 },
  { path: "  /trimmed  ", aiTrain: true },
  { path: `/${"x".repeat(MAX_OVERRIDE_PATH_CHARS)}`, search: false },
  null,
  "text",
  42,
]);
check(JSON.stringify(stored.map((o) => o.path)) === JSON.stringify(["/drafts", "/trimmed"]), `only absolute, whitespace-free, short, distinct paths with a boolean signal survive (${JSON.stringify(stored.map((o) => o.path))})`);
check(stored[0].signals.search === false && stored[0].signals.aiInput === undefined, "the first entry for a path wins; a later one can't widen it");
check(stored[1].signals.aiTrain === true && Object.keys(stored[1].signals).length === 1, "only boolean signals are kept");
check(normalizeOverrides(undefined).length === 0 && normalizeOverrides("x").length === 0 && normalizeOverrides({}).length === 0, "a missing or non-list value is no overrides");
check(normalizeOverrides(Array.from({ length: 80 }, (_, i) => ({ path: `/p${i}`, search: false }))).length === MAX_PATH_OVERRIDES, `at most ${MAX_PATH_OVERRIDES} overrides are kept`);
check(MAX_PATH_OVERRIDES === 20 && MAX_OVERRIDE_PATH_CHARS === 200, "the override limits are 20 paths of at most 200 characters");
for (const file of ["app/llms.txt/route.ts", "app/sitemap.xml/route.ts"]) {
  check(/if \(!site\) return new Response\("Not found", \{ status: 404 \}\)/.test(read(file)), `${file} is a 404 on a host with no published site`);
}
check(/if \(!site\) return notFound\(\)/.test(mdRoute), "the Markdown route is a 404 on a host with no published site");
check(/if \(!site\) return new Response\(buildPlatformRobotsTxt\(\)/.test(read("app/robots.txt/route.ts")), "robots.txt gives the app's own rules on a host with no published site");
check(/state:\s*"published",\s*deletedAt:\s*null/.test(read("lib/domain/publishing/site-agent-data.ts")), "the page list is published, undeleted items only");
check(/readSiteAccess\(site\)/.test(read("app/robots.txt/route.ts")) && /buildRobotsTxt\(\{[^}]*\bsignals: access\.signals\b/.test(read("app/robots.txt/route.ts")), "robots.txt serves the owner's saved signals");
check(/overrides: access\.overrides/.test(read("app/robots.txt/route.ts")), "robots.txt serves the owner's per-path overrides");
check(/overrides:\s*normalizeOverrides\(stored\?\.overrides\)/.test(read("lib/domain/publishing/site-agent-data.ts")), "stored overrides are validated by normalizeOverrides before they reach robots.txt");
const config = read("next.config.ts");
check(/source:\s*"\/:path\+\.md"[\s\S]{0,60}destination:\s*"\/api\/public\/markdown\/:path\+"/.test(config), "next.config rewrites /<path>.md to the Markdown route");
check(/rel="alternate"\s+type="text\/markdown"/.test(read("components/public/renderers/PublicItemRenderer.tsx")), "a published page announces its Markdown alternate");

// ── 6. The owner can change it, with an (i) on every choice ─────────────────
const validation = read("lib/features/settings/validation.ts");
check(/agentAccessSettingsSchema/.test(validation) && /agentAccess:\s*agentAccessSettingsSchema/.test(validation), "agentAccess is in userSettingsSchema");
check(/agentAccess:\s*\{\s*sites:\s*\{\}\s*\}/.test(validation), "DEFAULT_SETTINGS carries an empty agentAccess (the defaults live in DEFAULT_CRAWLER_SIGNALS)");
const store = read("state/settings-store.ts");
check(/setAgentAccessSettings:\s*async/.test(store) && /saveToBackend\(\{\s*agentAccess\s*\}/.test(store), "the store saves only the changed site's signals");
check(/agentAccess:\s*current\.agentAccess/.test(store), "the whole-snapshot save list includes agentAccess");
const ui = read("components/settings/sites/SiteCrawlerSettings.tsx");
for (const key of ["search", "aiInput", "aiTrain"]) {
  check(new RegExp(`key:\\s*"${key}"`).test(ui), `the settings UI has a toggle for ${key}`);
}
const toggleInfos = [...ui.matchAll(/\binfo:\s*"([^"]+)"/g)].length;
check(toggleInfos >= 3, `every toggle carries an (i) text (${toggleInfos})`);
check(/<SettingRow[\s\S]{0,400}info=\{/.test(ui) && /info="/.test(ui), "the settings rows pass info to SettingRow");
check(/requests that reputable crawlers honour/.test(ui), "the UI says these are requests, not locks");
check(/ChatGPT-User or Perplexity-User\) may not follow robots\.txt/.test(ui.replace(/\s+/g, " ")), "the UI says assistants fetching on a person's request may not follow robots.txt");
check(/label="Override for this path"/.test(ui) && /info="Use different rules for this page and everything under it/.test(ui), "the per-path override row carries its (i)");
const overridesSchema = /overrides: z\s*\.array\(\s*z\.object\(\{([\s\S]*?)\}\),?\s*\)\s*\.max\(20\)\s*\.optional\(\)/.exec(validation);
check(overridesSchema !== null && /path: z\.string\(\)\.max\(200\)/.test(overridesSchema[1]), "the settings schema bounds the override list (20) and each path (200)");
check(/isValidPath\(row\.path\)/.test(ui) && /SIGNAL_KEYS\.some\(\(key\) => row\[key\] !== "inherit"\)/.test(ui), "the UI saves only rows with a usable path and at least one choice");
check(
  /\.map\(\(site\) => \([\s\S]{0,200}<SiteCard\b[\s\S]{0,200}site=\{site\}/.test(read("app/(authenticated)/settings/sites/page.tsx")) &&
    /<SiteCrawlerSettings\s+tenantId=\{site\.id\}/.test(read("components/settings/sites/SiteCard.tsx")),
  "the Sites page shows the settings for each site",
);

if (failures > 0) {
  console.error(`\nagent-readable:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("agent-readable:check — defaults, robots signals, llms.txt, sitemap, reader-safe Markdown, shared seam, settings with (i)");
