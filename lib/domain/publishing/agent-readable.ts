/**
 * A published site, readable by AI (MCP-APPS-PLAN §8, D9, D21).
 *
 * Pure builders (no Prisma, no request): `robots.txt` with Content Signals,
 * `llms.txt`, `sitemap.xml`, and the Markdown alternate of a published note. The
 * routes (app/robots.txt, app/llms.txt, app/sitemap.xml, app/api/public/markdown)
 * only gather the rows and call these; `pnpm agent-readable:check` pins them.
 *
 * Three requests a site owner can make of crawlers, each a toggle:
 *   search   classic search engines may list the site          (default ON)
 *   aiInput  AI assistants may read a page to answer a question (default ON)
 *   aiTrain  AI companies may train models on the pages        (default OFF)
 * They are requests, not locks: reputable crawlers honour them, others ignore them.
 */
import type { JSONContent } from "@tiptap/core";
import { publicSafeBody } from "@/lib/domain/content/public-safe-body";
import { tiptapToMarkdown } from "@/lib/domain/content/markdown";

// ── Signals ─────────────────────────────────────────────────────────────────

export interface CrawlerSignals {
  search: boolean;
  aiInput: boolean;
  aiTrain: boolean;
}

/** Search on, AI answers on, training off (D21). Training is irreversible and gives nothing back. */
export const DEFAULT_CRAWLER_SIGNALS: CrawlerSignals = { search: true, aiInput: true, aiTrain: false };

/** What a stored value means: a missing or non-boolean field takes its default. */
export function normalizeSignals(raw: unknown): CrawlerSignals {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = (key: keyof CrawlerSignals) =>
    typeof r[key] === "boolean" ? (r[key] as boolean) : DEFAULT_CRAWLER_SIGNALS[key];
  return { search: pick("search"), aiInput: pick("aiInput"), aiTrain: pick("aiTrain") };
}

/** A path-and-below that overrides some of the site's signals. `path` starts with "/". */
export interface PathOverride {
  path: string;
  signals: Partial<CrawlerSignals>;
}

export const MAX_PATH_OVERRIDES = 20;
export const MAX_OVERRIDE_PATH_CHARS = 200;

/**
 * A stored list of per-path overrides → the ones worth acting on: an absolute
 * path with no whitespace or line break, at most one entry per path, only
 * boolean signals, at least one signal set, at most `MAX_PATH_OVERRIDES`.
 * Anything else is dropped rather than guessed at — the list goes into a text
 * file read by machines.
 */
export function normalizeOverrides(raw: unknown): PathOverride[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PathOverride[] = [];
  for (const entry of raw) {
    if (out.length >= MAX_PATH_OVERRIDES) break;
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const path = typeof e.path === "string" ? cleanPath(e.path.trim()) : null;
    if (!path || path.length > MAX_OVERRIDE_PATH_CHARS || seen.has(path)) continue;
    const signals: Partial<CrawlerSignals> = {};
    for (const key of ["search", "aiInput", "aiTrain"] as const) {
      if (typeof e[key] === "boolean") signals[key] = e[key] as boolean;
    }
    if (Object.keys(signals).length === 0) continue;
    seen.add(path);
    out.push({ path, signals });
  }
  return out;
}

/**
 * Which signal each named crawler answers to. Vendors use separate crawlers for
 * answering and for training, which is why one toggle can't cover them.
 * RE-CHECK the names against each vendor's documentation before relying on them:
 * vendors rename crawlers (listed from their published docs, 2026-12).
 */
export const NAMED_CRAWLERS: ReadonlyArray<{ agent: string; signal: keyof CrawlerSignals; vendor: string }> = [
  { agent: "OAI-SearchBot", signal: "search", vendor: "OpenAI" },
  { agent: "ChatGPT-User", signal: "aiInput", vendor: "OpenAI" },
  { agent: "GPTBot", signal: "aiTrain", vendor: "OpenAI" },
  { agent: "Claude-SearchBot", signal: "search", vendor: "Anthropic" },
  { agent: "Claude-User", signal: "aiInput", vendor: "Anthropic" },
  { agent: "ClaudeBot", signal: "aiTrain", vendor: "Anthropic" },
  { agent: "PerplexityBot", signal: "search", vendor: "Perplexity" },
  { agent: "Perplexity-User", signal: "aiInput", vendor: "Perplexity" },
  { agent: "Google-Extended", signal: "aiTrain", vendor: "Google" },
  { agent: "Applebot-Extended", signal: "aiTrain", vendor: "Apple" },
  { agent: "CCBot", signal: "aiTrain", vendor: "Common Crawl" },
  { agent: "Meta-ExternalAgent", signal: "aiTrain", vendor: "Meta" },
];

/**
 * An origin that goes into a text file read by machines. It comes from the request's
 * Host header, so it is parsed, never trusted: anything that isn't a plain http(s)
 * origin throws (a line break or a path can't ride along into a directive).
 */
export function safeOrigin(origin: string): string {
  const url = new URL(origin);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`not an http(s) origin: ${origin.slice(0, 60)}`);
  return url.origin;
}

const yesNo = (v: boolean) => (v ? "yes" : "no");

/** `Content-Signal: search=yes, ai-input=yes, ai-train=no` (the Cloudflare Content Signals vocabulary). */
export function contentSignalLine(s: CrawlerSignals): string {
  return `Content-Signal: search=${yesNo(s.search)}, ai-input=${yesNo(s.aiInput)}, ai-train=${yesNo(s.aiTrain)}`;
}

function cleanPath(path: string): string | null {
  // Only absolute paths; never a line break (a path can't smuggle in a directive).
  if (!path.startsWith("/") || /[\r\n\s]/.test(path)) return null;
  return path;
}

/** One group's lines: the site-wide stance, then each override that changes it. */
function groupLines(base: boolean, signal: keyof CrawlerSignals, overrides: PathOverride[]): string[] {
  const lines = [base ? "Allow: /" : "Disallow: /"];
  for (const o of overrides) {
    const path = cleanPath(o.path);
    const value = o.signals[signal];
    if (!path || typeof value !== "boolean" || value === base) continue;
    lines.push(value ? `Allow: ${path}` : `Disallow: ${path}`);
  }
  return lines;
}

export function buildRobotsTxt(input: {
  origin: string;
  signals: CrawlerSignals;
  overrides?: PathOverride[];
}): string {
  const { signals } = input;
  const origin = safeOrigin(input.origin);
  const overrides = input.overrides ?? [];
  const out: string[] = [
    "# Crawler signals for this site. They are requests that reputable crawlers honour;",
    "# they cannot stop a crawler that ignores them.",
    "User-agent: *",
    contentSignalLine(signals),
    ...groupLines(signals.search, "search", overrides),
    "",
  ];
  for (const crawler of NAMED_CRAWLERS) {
    out.push(`# ${crawler.vendor}`, `User-agent: ${crawler.agent}`, ...groupLines(signals[crawler.signal], crawler.signal, overrides), "");
  }
  out.push(`Sitemap: ${origin}/sitemap.xml`);
  return `${out.join("\n")}\n`;
}

/** The robots.txt for a host that serves the garden app itself, not a published site. */
export function buildPlatformRobotsTxt(): string {
  return [
    "User-agent: *",
    "Disallow: /content",
    "Disallow: /settings",
    "Disallow: /api/",
    "Disallow: /open/",
    "Allow: /",
    "",
  ].join("\n");
}

// ── Pages ───────────────────────────────────────────────────────────────────

export interface PublishedPage {
  /** Absolute path of the page, e.g. `/writing/hello`. */
  path: string;
  title: string;
  /** One line for llms.txt; may be empty. */
  summary?: string | null;
  /** Section the page is listed under (its path's title). */
  section?: string | null;
  updatedAt?: Date | null;
}

/** `/writing/hello` → `/writing/hello.md` (the Markdown alternate's address). */
export function markdownPathFor(path: string): string {
  return `${path.replace(/\/+$/, "")}.md`;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** llms.txt (llmstxt.org): the site's name, what it is, and its pages, linked to their Markdown. */
export function buildLlmsTxt(input: {
  origin: string;
  siteTitle: string;
  description?: string | null;
  pages: PublishedPage[];
}): string {
  const origin = safeOrigin(input.origin);
  const out: string[] = [`# ${oneLine(input.siteTitle) || "Site"}`];
  if (input.description && oneLine(input.description)) out.push("", `> ${oneLine(input.description)}`);
  const bySection = new Map<string, PublishedPage[]>();
  for (const page of input.pages) {
    const key = page.section ? oneLine(page.section) : "Pages";
    bySection.set(key, [...(bySection.get(key) ?? []), page]);
  }
  for (const [section, pages] of bySection) {
    out.push("", `## ${section}`);
    for (const page of pages) {
      const link = `[${oneLine(page.title).replace(/[[\]]/g, "") || page.path}](${origin}${markdownPathFor(page.path)})`;
      out.push(page.summary && oneLine(page.summary) ? `- ${link}: ${oneLine(page.summary)}` : `- ${link}`);
    }
  }
  return `${out.join("\n")}\n`;
}

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function buildSitemapXml(input: { origin: string; pages: PublishedPage[] }): string {
  const origin = safeOrigin(input.origin);
  const urls = input.pages.map((page) => {
    const lastmod = page.updatedAt ? `<lastmod>${page.updatedAt.toISOString()}</lastmod>` : "";
    return `  <url><loc>${xml(`${origin}${page.path}`)}</loc>${lastmod}</url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

// ── Markdown alternate ──────────────────────────────────────────────────────

/** Node types that serialize to real Markdown. Everything else is flattened to its text. */
const MARKDOWN_NATIVE = new Set([
  "doc", "paragraph", "text", "heading", "bulletList", "orderedList", "listItem", "taskList", "taskItem",
  "blockquote", "codeBlock", "horizontalRule", "hardBreak", "image", "table", "tableRow", "tableCell", "tableHeader", "callout",
]);

/** Inline atoms that carry a label worth keeping as text. */
function inlineLabel(node: JSONContent): string | null {
  const attrs = (node.attrs ?? {}) as Record<string, unknown>;
  if (node.type === "wikiLink") return String(attrs.alias || attrs.targetTitle || "") || null;
  if (node.type === "tag") return attrs.tagName ? `#${String(attrs.tagName)}` : null;
  return null;
}

/**
 * Turn custom blocks (columns, tabs, cards, windows…) into their text, so a reader
 * gets prose and never a base64 `dg-block` fence (that format is for round-tripping
 * a note in the editor, not for readers).
 */
export function flattenForReaders(node: JSONContent): JSONContent[] {
  if (MARKDOWN_NATIVE.has(node.type ?? "")) {
    return [node.content ? { ...node, content: node.content.flatMap(flattenForReaders) } : node];
  }
  const label = inlineLabel(node);
  if (label) return [{ type: "text", text: label }];
  // Unknown container: keep what it holds. Unknown atom with no text: drop it.
  return (node.content ?? []).flatMap(flattenForReaders);
}

/** Belt and braces: a `dg-block` fence (the editor's round-trip format) is dropped, never shown to a reader. */
export function withoutRoundTripFences(markdown: string): string {
  return markdown.replace(/```dg-block[\s\S]*?```/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** The Markdown a reader gets for a published note: safe body → flattened → Markdown, titled. */
export function publishedMarkdown(input: { title: string; bodyJson: JSONContent }): string {
  const safe = publicSafeBody(input.bodyJson);
  const flat: JSONContent = { type: "doc", content: (safe.content ?? []).flatMap(flattenForReaders) };
  const body = withoutRoundTripFences(tiptapToMarkdown(flat));
  const title = oneLine(input.title);
  return `${title ? `# ${title}\n\n` : ""}${body}\n`;
}
