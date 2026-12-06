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
  /**
   * True only on a cursor issued by a page that reached the end of the feed (`hasMore`
   * false), written as a `.c` suffix. Only such a cursor may take the "nothing changed"
   * shortcut. See `mayAnswerUnchanged`.
   */
  caughtUp?: boolean;
}

export function encodeCursor(cursor: SyncCursor): string {
  return `${cursor.seq}.${Math.floor(cursor.issuedAtMs / 1000)}${cursor.caughtUp ? ".c" : ""}`;
}

/** Null for anything malformed; the empty string means "from the beginning". */
export function decodeCursor(raw: string | null | undefined, nowMs: number): SyncCursor | null {
  if (raw === null || raw === undefined || raw === "") return { seq: "0", issuedAtMs: nowMs, caughtUp: false };
  const match = /^(\d{1,19})\.(\d{1,12})(\.c)?$/.exec(raw);
  if (!match) return null;
  return { seq: match[1], issuedAtMs: Number(match[2]) * 1000, caughtUp: match[3] === ".c" };
}

/**
 * May the feed answer "nothing changed" without reading Postgres? Only when the counter
 * hasn't moved AND this client already reached the end of the feed. The counter says
 * whether the garden changed, not whether this client has seen all of it. Found on the
 * first production sync (2026-12-05): page 1 handed back a token, page 2 sent it as
 * `seen`, the garden was quiet, so page 2 answered "nothing changed" and the walk stopped
 * at seq 225 of 1996, leaving every top-level folder undelivered. A cursor issued before
 * the `.c` mark existed carries no mark, so it gets one real read and then a marked cursor.
 */
export function mayAnswerUnchanged(cursor: SyncCursor, decision: FeedDecision): boolean {
  return !decision.queryDb && cursor.caughtUp === true;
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

// ─── Page budget ─────────────────────────────────────────────────────────────

/**
 * A page is projected in chunks, and stops early once it has used its time budget. Found on
 * the first production sync (2026-12-05): a first page renders up to 500 notes and exports
 * every database for exact sizes. That took minutes, the extension gave up at 30 s, and the
 * sizes were cached only at the end, so every retry started over and Finder stayed empty.
 * Chunks cache as they finish, so even a cut-off request leaves progress behind.
 */
export const FEED_CHUNK_SIZE = 25;
/**
 * A page can run one chunk past its budget, so budget + one cold chunk must stay inside the
 * 30 s timeout of extensions built before 2026-12-05. At 20 s, a cold first page reached
 * that limit in production; 8 s leaves room for a slow chunk.
 */
export const FEED_TIME_BUDGET_MS = 8_000;

/**
 * Whether to end the page after a chunk. Never before the cursor has moved: the page also
 * re-sends hot-window rows from BELOW the cursor (late commits), and a page that covered
 * only those would return the same cursor, so the extension would ask for it forever.
 */
export function shouldEndPage(state: {
  covered: number;
  total: number;
  elapsedMs: number;
  budgetMs: number;
  cursorAdvanced: boolean;
}): boolean {
  if (state.covered >= state.total) return true;
  return state.cursorAdvanced && state.elapsedMs >= state.budgetMs;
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
// `demo` (a Live Demo) shows as a plain folder holding its site's files
// (LIVE-DEMOS-PLAN §14.4); its publish state stays in DG.
export const FINDER_KINDS = ["folder", "note", "file", "external", "data", "html", "code", "demo"] as const;
export type FinderKind = (typeof FINDER_KINDS)[number];

export function isFinderKind(contentType: string): contentType is FinderKind {
  return (FINDER_KINDS as readonly string[]).includes(contentType);
}

/** Layout B: only folders hold children directly; any other type holds them via `:contents`. */
export function holdsViaContents(contentType: string): boolean {
  return !showsAsFolder(contentType);
}

/** Kinds Finder shows as a folder that holds its children directly. */
export function showsAsFolder(contentType: string): boolean {
  return contentType === "folder" || contentType === "demo";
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
    case "demo":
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

// ─── Writes (D10) ────────────────────────────────────────────────────────────

/** Finder's Trash as the extension knows it (maps to `.trashContainer`). */
export const FINDER_TRASH_ID = "trash";

/** Recorded on the trash entry's snapshot when Finder trashed the item (D10). */
export const TRASHED_VIA_FINDER = "finder";

export type FinderPlacement = "live" | "trash" | "gone";

/**
 * Where a node belongs in Finder: live in its folder, in Finder's Trash, or nowhere.
 * Only content Finder itself trashed sits in Finder's Trash — emptying the Mac's Trash
 * deletes permanently, so web-trashed content must stay out of its reach (D10).
 */
export function finderPlacement(node: VisibilityInput & { trashedViaFinder?: boolean }): FinderPlacement {
  if (!node.inScope || node.role !== "primary" || !isFinderKind(node.contentType)) return "gone";
  if (node.deletedAt === null) return "live";
  return node.trashedViaFinder ? "trash" : "gone";
}

const nfc = (s: string) => s.normalize("NFC");

function splitExtension(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? { stem: name.slice(0, dot), ext: name.slice(dot) } : { stem: name, ext: "" };
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The title a Finder rename asks for, or null when the new name doesn't change the title.
 *
 * - A name equal to what Finder already shows — or that plus the extension's own " (n)"
 *   uniqueness suffix — is not a rename: moving `Q3- plan - review.dgnote` must never
 *   rewrite the stored title `Q3: plan / review`.
 * - The kind's own extension is stripped, unless the current title carried it itself
 *   (`build.sh`, `Report.pdf` as a title stay whole).
 * - `:` is how a typed `/` reaches the disk, so it becomes `/` again.
 * - `contentsFolder`: the name is a `:contents` folder's, which renames its note.
 */
export function titleForRename(name: string, current: NameInput, opts: { contentsFolder?: boolean } = {}): string | null {
  const ownName = finderName(current);
  const shown = nfc(opts.contentsFolder ? contentsFolderName(ownName) : ownName);
  const asked = nfc(name);
  if (asked === shown) return null;

  const { stem, ext } = opts.contentsFolder ? { stem: shown, ext: "" } : splitExtension(shown);
  if (new RegExp(`^${escapeRegExp(stem)} \\(\\d+\\)${escapeRegExp(ext)}$`).test(asked)) return null;

  let title = asked;
  const titleCarriesExt = ext !== "" && sanitizeFinderName(current.title).toLowerCase().endsWith(ext.toLowerCase());
  if (ext !== "" && !titleCarriesExt && title.toLowerCase().endsWith(ext.toLowerCase())) {
    title = title.slice(0, -ext.length);
  }
  title = title.replace(/:/g, "/").trim();
  return title === nfc(current.title) ? null : title;
}
