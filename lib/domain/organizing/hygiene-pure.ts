/**
 * Garden hygiene — the rules behind `find_clutter` (in-app) and
 * `garden_find_clutter` (MCP). PURE: no Prisma, no `ai`, no server imports, so
 * `pnpm organizing:check` pins every rule and the two surfaces only apply them.
 *
 * What it is for (PRODUCT-PRINCIPLES.md §1): the user already keeps folders. The
 * AI's first job in organizing is to FIND what has drifted out of them — a tab
 * left open for weeks, a note nobody links to, two copies of one note, a folder
 * nothing lives in — and to OFFER, in words, where it could go. These are reads.
 * Nothing here moves, tags, sorts or deletes; the writes come later, each behind
 * its own consent (ORGANIZING-TOOLS-PLAN.md).
 *
 * Four rules the gate holds:
 *
 *   1. LEVERS, NEVER SILENT CAPS (principle 3: AI context is the user's money).
 *      Every report says "showing a–b of N" and names the levers that change it
 *      (`limit`, `offset`, `days`, `folder`). A lever that was clamped says so.
 *      An unknown `kind` is a teaching refusal, not a throw (schemas describe
 *      shape; execute judges).
 *   2. A REPORT NEVER CARRIES A BODY. Rows are id, title, type, parent title and
 *      ages — nothing from a note's text. Duplicate detection compares the
 *      private-stripped `searchText` column in the database and returns only ids,
 *      so private (commented-out) content never reaches a model, and two notes
 *      that differ only in private text read as "same visible text", never as
 *      "same".
 *   3. HONEST WORDS. There is no view history in the garden, so "stale" means
 *      *sitting in a workspace and not edited*; the tool says that, not "unread".
 *   4. IT ONLY READS. The report ends with what the user could ask for, never
 *      with a claim that anything changed.
 */

export const HYGIENE_KINDS = ["overview", "stale_tabs", "orphans", "duplicates", "empty_folders"] as const;
export type HygieneKind = (typeof HYGIENE_KINDS)[number];

/** Days a thing must have sat before it counts as clutter, when the caller names none. */
export const DEFAULT_DAYS: Record<"stale_tabs" | "orphans" | "empty_folders", number> = {
  stale_tabs: 14,
  // A note captured this week has not had its chance to be filed yet.
  orphans: 7,
  empty_folders: 7,
};
export const MAX_DAYS = 3650;

/** A page is short by default (it is the user's money), and the overview is shorter still. */
export const DEFAULT_LIMIT = 15;
/** One call's ceiling. Past it the report says so and `offset` pages on: nothing is silently cut. */
export const MAX_LIMIT = 100;
/** The overview names this many examples per kind. */
export const OVERVIEW_EXAMPLES = 3;

/** A text must be at least this long to be called a duplicate (two blank notes are not "the same note"). */
export const MIN_DUPLICATE_TEXT_CHARS = 40;

export interface HygieneLevers {
  kind: HygieneKind;
  /** Age threshold in days; null = the kind's own default. */
  days: number | null;
  folder: string | null;
  workspace: string | null;
  limit: number;
  offset: number;
  /** What was adjusted, said back to the model (a clamp is never silent). */
  notes: string[];
  /** Set when `kind` is not one this tool knows. Flat result: this tsconfig does not narrow unions. */
  refusal?: string;
}

function whole(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.floor(n) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Reads what the model sent. Describe-only schema, so every judgement is here:
 * vocabulary resolves (case, spaces and hyphens), bounds clamp WITH a note, and
 * a kind that means nothing teaches the accepted ones in one reply.
 */
export function resolveLevers(raw: Record<string, unknown> | null | undefined): HygieneLevers {
  const input = raw ?? {};
  const notes: string[] = [];
  const askedKind = text(input.kind);
  const normalized = askedKind ? askedKind.toLowerCase().replace(/[\s-]+/g, "_") : "overview";
  const aliases: Record<string, HygieneKind> = {
    stale: "stale_tabs",
    tabs: "stale_tabs",
    stale_tab: "stale_tabs",
    orphan: "orphans",
    orphaned_notes: "orphans",
    duplicate: "duplicates",
    dupes: "duplicates",
    empty: "empty_folders",
    empty_folder: "empty_folders",
    all: "overview",
  };
  const kind = (HYGIENE_KINDS as readonly string[]).includes(normalized) ? (normalized as HygieneKind) : aliases[normalized];

  const levers: HygieneLevers = {
    kind: kind ?? "overview",
    days: null,
    folder: text(input.folder),
    workspace: text(input.workspace),
    limit: DEFAULT_LIMIT,
    offset: 0,
    notes,
  };
  if (!kind) {
    levers.refusal = `"${askedKind}" is not a kind of clutter I can look for. Choose one of: ${HYGIENE_KINDS.join(", ")} (overview counts all four; leave kind out for it).`;
    return levers;
  }

  const days = whole(input.days);
  if (days !== null) {
    if (days < 1) {
      levers.days = 1;
      notes.push("days must be at least 1, so I used 1.");
    } else if (days > MAX_DAYS) {
      levers.days = MAX_DAYS;
      notes.push(`days is capped at ${MAX_DAYS}, so I used that.`);
    } else {
      levers.days = days;
    }
  }
  const limit = whole(input.limit);
  if (limit !== null) {
    if (limit < 1) {
      notes.push(`limit must be at least 1, so I kept ${DEFAULT_LIMIT}.`);
    } else if (limit > MAX_LIMIT) {
      levers.limit = MAX_LIMIT;
      notes.push(`limit is ${MAX_LIMIT} at most per call, so I used ${MAX_LIMIT}; pass offset to read on.`);
    } else {
      levers.limit = limit;
    }
  }
  const offset = whole(input.offset);
  if (offset !== null) {
    if (offset < 0) notes.push("offset cannot be negative, so I started at 0.");
    else levers.offset = offset;
  }
  return levers;
}

export function daysFor(kind: "stale_tabs" | "orphans" | "empty_folders", levers: Pick<HygieneLevers, "days">): number {
  return levers.days ?? DEFAULT_DAYS[kind];
}

/** The instant before which something is old enough to count. */
export function cutoffFor(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 86_400_000);
}

export function ageInDays(since: Date, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - since.getTime()) / 86_400_000));
}

// ── Rows (what the readers hand back; nothing here is body text) ──────────────

export interface ClutterItem {
  id: string;
  title: string;
  type: string;
  /** The title of the folder or note it sits in; null at the top level. */
  parent: string | null;
}

export interface StaleTabRow extends ClutterItem {
  workspaceId: string;
  workspaceName: string;
  /** When the item joined the workspace. */
  addedAt: Date;
  /** When the item itself was last edited. */
  updatedAt: Date;
}

export interface OrphanRow extends ClutterItem {
  createdAt: Date;
  updatedAt: Date;
}

export interface EmptyFolderRow extends ClutterItem {
  createdAt: Date;
  updatedAt: Date;
}

export interface DuplicateCandidate extends ClutterItem {
  /** Identical private-stripped text shares a fingerprint (an md5 the database made); null = too short to judge. */
  textFingerprint: string | null;
  parentId: string | null;
  updatedAt: Date;
}

export type DuplicateReason = "same-text" | "same-title";
export interface DuplicateGroup {
  reason: DuplicateReason;
  items: DuplicateCandidate[];
}

// ── Staleness and ranking ─────────────────────────────────────────────────────

/**
 * Idle time of a tab: how long it has sat in the workspace with the item
 * unedited. Both clocks must be past the threshold, so an item the user is still
 * writing in is never stale however long its tab has been there.
 */
export function idleDays(row: Pick<StaleTabRow, "addedAt" | "updatedAt">, now: Date): number {
  const last = row.addedAt.getTime() > row.updatedAt.getTime() ? row.addedAt : row.updatedAt;
  return ageInDays(last, now);
}

export function isStaleTab(row: Pick<StaleTabRow, "addedAt" | "updatedAt">, cutoff: Date): boolean {
  return row.addedAt.getTime() < cutoff.getTime() && row.updatedAt.getTime() < cutoff.getTime();
}

/** Longest idle first; ties by title so the order is stable between pages. */
export function rankStaleTabs(rows: readonly StaleTabRow[], now: Date): StaleTabRow[] {
  return [...rows].sort((a, b) => idleDays(b, now) - idleDays(a, now) || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** Longest untouched first. */
export function rankByNeglect<T extends { title: string; id: string; updatedAt: Date }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

// ── Duplicates ────────────────────────────────────────────────────────────────

/**
 * A title compared the way a person would: case, spacing and the "copy"/"(2)"
 * marks a duplicate usually picks up are ignored. Never empty (an untitled note
 * is not a duplicate of every other untitled note).
 */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^copy of /, "")
    .replace(/(?: \(\d+\)| copy(?: \d+)?)+$/g, "")
    .trim();
}

/**
 * Likely duplicates: (a) notes whose visible text is identical, wherever they
 * live; (b) notes with the same normalized title in the SAME folder (the file
 * system's own collision). A (b) group that is only a subset of an (a) group is
 * dropped: it says nothing new. Biggest groups first, then the most recently
 * touched, so the page opens on what is most likely to be one note twice.
 */
export function groupDuplicates(candidates: readonly DuplicateCandidate[]): DuplicateGroup[] {
  const byText = new Map<string, DuplicateCandidate[]>();
  for (const c of candidates) {
    if (!c.textFingerprint) continue;
    byText.set(c.textFingerprint, [...(byText.get(c.textFingerprint) ?? []), c]);
  }
  const textGroups: DuplicateGroup[] = [...byText.values()].filter((g) => g.length > 1).map((items) => ({ reason: "same-text", items }));

  const byTitle = new Map<string, DuplicateCandidate[]>();
  for (const c of candidates) {
    const key = normalizeTitle(c.title);
    if (!key || key === "untitled") continue;
    const slot = `${c.parentId ?? "root"}::${c.type}::${key}`;
    byTitle.set(slot, [...(byTitle.get(slot) ?? []), c]);
  }
  const covered = textGroups.map((g) => new Set(g.items.map((i) => i.id)));
  const titleGroups: DuplicateGroup[] = [...byTitle.values()]
    .filter((g) => g.length > 1)
    .filter((g) => !covered.some((set) => g.every((i) => set.has(i.id))))
    .map((items) => ({ reason: "same-title", items }));

  const newest = (g: DuplicateGroup) => Math.max(...g.items.map((i) => i.updatedAt.getTime()));
  return [...textGroups, ...titleGroups]
    .map((g) => ({ ...g, items: [...g.items].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id)) }))
    .sort((a, b) => b.items.length - a.items.length || newest(b) - newest(a) || a.items[0].id.localeCompare(b.items[0].id));
}

// ── Paging ────────────────────────────────────────────────────────────────────

export interface Page<T> {
  items: T[];
  total: number;
  /** 1-based position of the first/last shown; 0/0 when nothing is shown. */
  from: number;
  to: number;
  nextOffset: number | null;
}

export function pageOf<T>(all: readonly T[], limit: number, offset: number): Page<T> {
  const items = all.slice(offset, offset + limit);
  const to = offset + items.length;
  return { items, total: all.length, from: items.length ? offset + 1 : 0, to: items.length ? to : 0, nextOffset: to < all.length ? to : null };
}

// ── What the model is told ────────────────────────────────────────────────────

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const where = (parent: string | null) => (parent ? ` in "${parent}"` : " at the top level");
const short = (name: string) => (name.length > 60 ? `${name.slice(0, 59)}…` : name);
const quote = (title: string) => `"${title.replace(/\s+/g, " ").trim().slice(0, 120) || "Untitled"}"`;

/** The last lines of a page: where it stopped, and the levers that change it. Never absent when a page is partial. */
export function footerFor<T>(page: Page<T>, levers: Pick<HygieneLevers, "kind" | "limit" | "notes">, extra: readonly string[] = []): string[] {
  const lines: string[] = [];
  if (page.total === 0) return lines;
  if (page.nextOffset !== null) {
    lines.push(
      `Showing ${page.from}–${page.to} of ${page.total}. More: offset ${page.nextOffset} (limit is up to ${MAX_LIMIT}); narrow it with days or folder.`
    );
  } else if (page.from > 1) {
    lines.push(`Showing ${page.from}–${page.to}, the last of ${page.total}.`);
  } else {
    lines.push(`That is all ${page.total}.`);
  }
  lines.push(...extra);
  return lines;
}

export const READ_ONLY_REMINDER =
  "This only looks; nothing was moved, tagged, sorted or deleted. Tell the user what you found and OFFER where it could go (a folder they already have); do not claim any of it is fixed.";

export function describeStaleTabs(rows: readonly StaleTabRow[], page: Page<StaleTabRow>, levers: HygieneLevers, now: Date): string {
  const days = daysFor("stale_tabs", levers);
  const out = [`Stale tabs: ${plural(page.total, "item")} sitting in a workspace for ${days}+ days without being edited.`];
  if (page.total === 0) out.push("None. (There is no view history, so this means 'in a workspace and not edited', not 'unread'.)");
  for (const row of page.items) {
    out.push(`- ${quote(row.title)} [${row.type}] (id: ${row.id})${where(row.parent)} · in workspace "${short(row.workspaceName)}" · idle ${idleDays(row, now)}d`);
  }
  out.push(...footerFor(page, levers, rows.length ? ["There is no view history, so 'idle' = in the workspace and not edited; the user may still read it."] : []));
  return out.join("\n");
}

export function describeOrphans(page: Page<OrphanRow>, levers: HygieneLevers, now: Date): string {
  const days = daysFor("orphans", levers);
  const out = [`Orphan notes: ${plural(page.total, "note")} older than ${days} days with no folder, no links to them, no tags and no shortcut.`];
  if (page.total === 0) out.push("None.");
  for (const row of page.items) out.push(`- ${quote(row.title)} (id: ${row.id}) · created ${ageInDays(row.createdAt, now)}d ago, last edited ${ageInDays(row.updatedAt, now)}d ago`);
  out.push(...footerFor(page, levers, page.total ? ["These are at the top level of the garden. A good home is a folder the user already has: find it with garden_list_tree / search, and offer it."] : []));
  return out.join("\n");
}

export function describeEmptyFolders(page: Page<EmptyFolderRow>, levers: HygieneLevers, now: Date): string {
  const days = daysFor("empty_folders", levers);
  const out = [`Empty folders: ${plural(page.total, "folder")} older than ${days} days with nothing in them.`];
  if (page.total === 0) out.push("None.");
  for (const row of page.items) out.push(`- ${quote(row.title)} (id: ${row.id})${where(row.parent)} · created ${ageInDays(row.createdAt, now)}d ago`);
  out.push(...footerFor(page, levers, page.total ? ["An empty folder may be waiting for something on purpose; ask before suggesting it go."] : []));
  return out.join("\n");
}

export function describeDuplicates(page: Page<DuplicateGroup>, levers: HygieneLevers): string {
  const out = [`Likely duplicates: ${plural(page.total, "group")} of notes.`];
  if (page.total === 0) out.push("None.");
  page.items.forEach((group, i) => {
    out.push(
      `${page.from + i}. ${group.reason === "same-text" ? "Same visible text (private parts are not compared)" : "Same title in the same folder"}:`
    );
    for (const item of group.items) out.push(`   - ${quote(item.title)} (id: ${item.id})${where(item.parent)}`);
  });
  out.push(...footerFor(page, levers, page.total ? ["Same text means the visible text matches, not that the notes are interchangeable: read both before suggesting one go."] : []));
  return out.join("\n");
}

export interface OverviewCounts {
  staleTabs: number;
  orphans: number;
  duplicateGroups: number;
  emptyFolders: number;
  staleDays: number;
  orphanDays: number;
  emptyDays: number;
}

/** One cheap look at all four, with the call that opens each. */
export function describeOverview(counts: OverviewCounts, examples: { staleTabs: readonly string[]; orphans: readonly string[]; duplicates: readonly string[]; emptyFolders: readonly string[] }): string {
  const line = (label: string, n: number, detail: string, kind: string, eg: readonly string[]) =>
    `- ${label}: ${n}${n ? ` ${detail} — e.g. ${eg.map(quote).join(", ")}. Open with kind "${kind}".` : " (none)"}`;
  return [
    "Garden hygiene (counts only; ask for one kind to see its items):",
    line("Stale tabs", counts.staleTabs, `in a workspace ${counts.staleDays}+ days unedited`, "stale_tabs", examples.staleTabs),
    line("Orphan notes", counts.orphans, `with no folder, links, tags or shortcut, older than ${counts.orphanDays} days`, "orphans", examples.orphans),
    line("Duplicate groups", counts.duplicateGroups, "of likely duplicate notes", "duplicates", examples.duplicates),
    line("Empty folders", counts.emptyFolders, `older than ${counts.emptyDays} days`, "empty_folders", examples.emptyFolders),
    READ_ONLY_REMINDER,
  ].join("\n");
}

/** The adjustments made to the caller's levers, prefixed to a report. */
export function withLeverNotes(report: string, levers: Pick<HygieneLevers, "notes">): string {
  return levers.notes.length ? `${levers.notes.join(" ")}\n${report}` : report;
}
