/**
 * Pure rules for the Finder change feed (FILE-PROVIDER-SYNC-API.md D1–D6, layout B).
 * No database, no network: `pnpm sync:check` exercises every function here with fixtures.
 */

// ─── Cursor (D1, D2) ─────────────────────────────────────────────────────────

/**
 * A cursor is `<syncSeq>.<issuedAtSeconds>`. The purge log keeps 90 days, so a cursor
 * issued more than CURSOR_MAX_AGE ago may have missed a pruned purge: the feed answers
 * 410 and macOS re-enumerates (NSFileProviderError.syncAnchorExpired).
 */
export const CURSOR_MAX_AGE_MS = 85 * 24 * 60 * 60 * 1000;

export interface SyncCursor {
  /** Decimal string: syncSeq is a Postgres BIGINT. */
  seq: string;
  issuedAtMs: number;
}

export function encodeCursor(cursor: SyncCursor): string {
  return `${cursor.seq}.${Math.floor(cursor.issuedAtMs / 1000)}`;
}

/** Null for anything malformed; the empty string means "from the beginning". */
export function decodeCursor(raw: string | null | undefined, nowMs: number): SyncCursor | null {
  if (raw === null || raw === undefined || raw === "") return { seq: "0", issuedAtMs: nowMs };
  const match = /^(\d{1,19})\.(\d{1,12})$/.exec(raw);
  if (!match) return null;
  return { seq: match[1], issuedAtMs: Number(match[2]) * 1000 };
}

export function isCursorExpired(cursor: SyncCursor, nowMs: number): boolean {
  return cursor.seq !== "0" && nowMs - cursor.issuedAtMs > CURSOR_MAX_AGE_MS;
}

// ─── "Anything changed?" decision (D4) ───────────────────────────────────────

/**
 * A bump can land just before its transaction commits, and bumps are debounced per process
 * (5 s). Inside this window the feed always asks Postgres, which is awake anyway because
 * someone just wrote. INVARIANT: HOT_WINDOW > the helper's post-change interval (60 s) +
 * the bump debounce, so the poll after a change always lands inside it.
 */
export const HOT_WINDOW_MS = 2 * 60 * 1000;

export interface SyncCounter {
  epoch: string;
  gen: string;
  lastChangedAtMs: number;
}

export function counterToken(counter: SyncCounter): string {
  return `${counter.epoch}.${counter.gen}`;
}

export interface FeedDecision {
  queryDb: boolean;
  /** The token to hand back; null when the counter is unavailable. */
  token: string | null;
  /** Garden-wide quiet time, for the helper's backoff; null when unknown. */
  quietForMs: number | null;
  reason: "no-counter" | "counter-moved" | "hot-window" | "unchanged";
}

export function decideFeed(counter: SyncCounter | null, seenToken: string | null, nowMs: number): FeedDecision {
  if (!counter) return { queryDb: true, token: null, quietForMs: null, reason: "no-counter" };
  const token = counterToken(counter);
  const quietForMs = Math.max(0, nowMs - counter.lastChangedAtMs);
  if (seenToken !== token) return { queryDb: true, token, quietForMs, reason: "counter-moved" };
  if (quietForMs < HOT_WINDOW_MS) return { queryDb: true, token, quietForMs, reason: "hot-window" };
  return { queryDb: false, token, quietForMs, reason: "unchanged" };
}

// ─── Ids (layout B gap 8) ────────────────────────────────────────────────────

export const CONTENTS_SUFFIX = ":contents";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A non-UUID in a `@db.Uuid` filter THROWS; every sync route checks ids with this first. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function contentsId(noteId: string): string {
  return `${noteId}${CONTENTS_SUFFIX}`;
}

/** The note behind a Finder-only `<noteId>:contents` id, or null for any other id. */
export function noteIdOfContents(id: string): string | null {
  if (!id.endsWith(CONTENTS_SUFFIX)) return null;
  const noteId = id.slice(0, -CONTENTS_SUFFIX.length);
  return isUuid(noteId) ? noteId : null;
}

/** Gap 8: the id a write may store as a parent. `:contents` → its note; non-UUID → null. */
export function storableParentId(id: string): string | null {
  const noteId = noteIdOfContents(id);
  if (noteId) return noteId;
  return isUuid(id) ? id : null;
}

// ─── What Finder shows (D6) ──────────────────────────────────────────────────

/** Content types that have a Finder shape in 1a. Stubs stay out until they have one. */
export const FINDER_KINDS = ["folder", "note", "file", "external", "data", "html", "code"] as const;
export type FinderKind = (typeof FINDER_KINDS)[number];

export function isFinderKind(contentType: string): contentType is FinderKind {
  return (FINDER_KINDS as readonly string[]).includes(contentType);
}

/** Layout B: only folders hold children directly; any other type holds them via `:contents`. */
export function holdsViaContents(contentType: string): boolean {
  return contentType !== "folder";
}

export interface VisibilityInput {
  contentType: string;
  role: string;
  deletedAt: Date | null;
  inScope: boolean;
}

/** In Finder iff primary, not trashed, in the token's scope, and of a kind Finder can show. */
export function isVisibleInFinder(node: VisibilityInput): boolean {
  return node.inScope && node.deletedAt === null && node.role === "primary" && isFinderKind(node.contentType);
}

const CODE_EXTENSIONS: Record<string, string> = {
  javascript: "js", typescript: "ts", python: "py", ruby: "rb", rust: "rs", go: "go",
  java: "java", kotlin: "kt", swift: "swift", c: "c", cpp: "cpp", csharp: "cs", php: "php",
  shell: "sh", bash: "sh", sql: "sql", json: "json", yaml: "yml", markdown: "md", css: "css",
  html: "html", xml: "xml", toml: "toml",
};

export interface NameInput {
  title: string;
  contentType: FinderKind;
  /** Files: the stored extension; code: the language. */
  fileExtension?: string | null;
  language?: string | null;
}

/** Finder can't hold "/" in a name, and ":" shows as "/" in Finder. Server keeps the raw title. */
export function sanitizeFinderName(title: string): string {
  const cleaned = title.replace(/[/:]/g, "-").replace(/[\u0000-\u001f]/g, "").trim();
  return cleaned.length > 0 ? cleaned : "Untitled";
}

function withExtension(stem: string, ext: string): string {
  return stem.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? stem : `${stem}.${ext}`;
}

/**
 * The Finder file name for a node, before per-folder uniqueness. The extension makes names
 * unique per folder (case-insensitive, Unicode-normalised) and keeps the mapping locally.
 */
export function finderName(input: NameInput): string {
  const stem = sanitizeFinderName(input.title);
  switch (input.contentType) {
    case "folder":
      return stem;
    case "note":
      return withExtension(stem, "dgnote");
    case "data":
      return withExtension(stem, "csv");
    case "external":
      return withExtension(stem, "webloc");
    case "html":
      return withExtension(stem, "html");
    case "code": {
      const ext = CODE_EXTENSIONS[(input.language ?? "").toLowerCase()] ?? "txt";
      return /\.[A-Za-z0-9]{1,8}$/.test(stem) ? stem : `${stem}.${ext}`;
    }
    case "file": {
      const ext = (input.fileExtension ?? "").replace(/^\./, "");
      return ext ? withExtension(stem, ext) : stem;
    }
  }
}

/** The contents folder takes the note's name without its extension (layout B). */
export function contentsFolderName(holderFinderName: string): string {
  const dot = holderFinderName.lastIndexOf(".");
  return dot > 0 ? holderFinderName.slice(0, dot) : holderFinderName;
}

/** A webloc is a tiny XML plist holding one URL. */
export function weblocBody(url: string): string {
  const escaped = url.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
\t<key>URL</key>
\t<string>${escaped}</string>
</dict>
</plist>
`;
}

/** Versions travel as decimal strings of epoch ms: macOS compares them for equality only. */
export function versionOf(date: Date | null | undefined): string {
  return date ? String(date.getTime()) : "0";
}
