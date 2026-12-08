/**
 * The rules behind the AI demo tools (LIVE-DEMOS-PLAN.md §14.3): paths,
 * which kind of garden item a path becomes, exact-text patch edits, search.
 *
 * Tools speak PATHS ("css/site.css"), never item ids, so an AI sees files in
 * a folder whether it works on a desktop or a phone. A path maps onto the
 * tree exactly as publishing does (lib/paths.ts): folders are directories, an
 * item's title is its file name.
 *
 * Pure — no Prisma, no React. Pinned by `pnpm demos:tools:check`.
 */

import { demoSegmentProblem } from "./paths";

export const MAX_DEMO_PATH_DEPTH = 32;
/** Text written through the tools; bigger files belong in `garden_upload_file`. */
export const MAX_DEMO_TEXT_BYTES = 1024 * 1024;
export const MAX_SEARCH_MATCHES = 200;

export interface DemoPathParse {
  /** Set when the path is usable. */
  segments?: string[];
  /** The normalized path ("css/site.css"). */
  path?: string;
  error?: string;
}

/** "./css//site.css" → css/site.css. Refuses traversal and names a URL can't carry. */
export function parseDemoPath(raw: string): DemoPathParse {
  const trimmed = (raw ?? "").trim().replace(/\\/g, "/");
  if (!trimmed) return { error: "The path is empty." };
  const segments = trimmed.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.length === 0) return { error: "The path names no file." };
  if (segments.some((segment) => segment === "..")) return { error: "Paths can't contain \"..\"." };
  if (segments.length > MAX_DEMO_PATH_DEPTH) return { error: "The path is nested too deeply." };
  for (const segment of segments) {
    const problem = demoSegmentProblem(segment);
    if (problem) return { error: `"${segment}": ${problem}` };
  }
  return { segments, path: segments.join("/") };
}

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  css: "css",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  ts: "typescript",
  tsx: "tsx",
  json: "json",
  md: "markdown",
  svg: "svg",
  xml: "xml",
  txt: "text",
  yml: "yaml",
  yaml: "yaml",
  webmanifest: "json",
};

export type DemoTextKind = "html" | "code";

/** What a text file at this name is stored as: HTML items for pages, code items for the rest. */
export function textKindForName(name: string): DemoTextKind {
  return /\.html?$/i.test(name) ? "html" : "code";
}

/** The code item's language for a file name; "text" when the extension isn't known. */
export function languageForName(name: string): string {
  const ext = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  return (ext && LANGUAGE_BY_EXTENSION[ext]) || "text";
}

export interface DemoEdit {
  oldText: string;
  newText: string;
}

export interface DemoEditResult {
  /** The edited text, when every edit applied. */
  text?: string;
  /** Why not: which edit (0-based) and the reason. Nothing is applied on failure. */
  error?: { index: number; reason: string };
}

/**
 * Apply exact-text edits in order (Claude Code's `Edit` semantics): each
 * `oldText` must occur EXACTLY ONCE in the text as it stands after the edits
 * before it. All or nothing: one failure leaves the file untouched.
 */
export function applyDemoEdits(text: string, edits: DemoEdit[]): DemoEditResult {
  if (edits.length === 0) return { error: { index: 0, reason: "No edits were given." } };
  let current = text;
  for (let index = 0; index < edits.length; index += 1) {
    const { oldText, newText } = edits[index];
    if (!oldText) return { error: { index, reason: "oldText is empty. Use garden_demo_write to replace a whole file." } };
    if (oldText === newText) return { error: { index, reason: "oldText and newText are the same." } };
    const first = current.indexOf(oldText);
    if (first < 0) {
      return { error: { index, reason: "oldText was not found. Read the file again and copy the text exactly, including whitespace." } };
    }
    if (current.indexOf(oldText, first + 1) >= 0) {
      return { error: { index, reason: "oldText occurs more than once. Include more surrounding text so it matches exactly one place." } };
    }
    current = current.slice(0, first) + newText + current.slice(first + oldText.length);
  }
  return { text: current };
}

export interface DemoSearchMatch {
  path: string;
  line: number;
  text: string;
}

export interface DemoSearchResult {
  matches: DemoSearchMatch[];
  truncated: boolean;
  error?: string;
}

/** Line-by-line search across text files. `regex` uses JavaScript syntax. */
export function searchDemoFiles(
  files: Array<{ path: string; text: string }>,
  query: string,
  options: { regex?: boolean; caseSensitive?: boolean } = {},
): DemoSearchResult {
  if (!query) return { matches: [], truncated: false, error: "The query is empty." };
  let test: (line: string) => boolean;
  if (options.regex) {
    let pattern: RegExp;
    try {
      pattern = new RegExp(query, options.caseSensitive ? "" : "i");
    } catch {
      return { matches: [], truncated: false, error: "The query isn't a valid regular expression." };
    }
    test = (line) => pattern.test(line);
  } else {
    const needle = options.caseSensitive ? query : query.toLowerCase();
    test = (line) => (options.caseSensitive ? line : line.toLowerCase()).includes(needle);
  }
  const matches: DemoSearchMatch[] = [];
  for (const file of files) {
    const lines = file.text.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      if (!test(lines[i])) continue;
      if (matches.length >= MAX_SEARCH_MATCHES) return { matches, truncated: true };
      matches.push({ path: file.path, line: i + 1, text: lines[i].length > 240 ? `${lines[i].slice(0, 240)}…` : lines[i] });
    }
  }
  return { matches, truncated: false };
}

/** Lines `offset`..`offset+limit-1` (1-based), numbered like `cat -n`, for reading large files in parts. */
export function sliceLines(text: string, offset = 1, limit?: number): { text: string; totalLines: number; nextOffset: number | null } {
  const lines = text.split("\n");
  const start = Math.max(1, Math.floor(offset));
  const end = limit ? Math.min(lines.length, start + Math.floor(limit) - 1) : lines.length;
  const width = String(end).length;
  const out = lines.slice(start - 1, end).map((line, i) => `${String(start + i).padStart(width, " ")}\t${line}`);
  return { text: out.join("\n"), totalLines: lines.length, nextOffset: end < lines.length ? end + 1 : null };
}
