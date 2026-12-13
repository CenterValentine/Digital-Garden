/**
 * Which content HOLDS other content in the tree — the one table.
 *
 * A folder always has. Since 2026-12-02 every NOTE does too (owner): a note
 * that accumulates related material keeps it under itself, the user's own
 * structure rather than a parallel folder (PRODUCT-PRINCIPLES.md, 1).
 * Charters were the first notes to hold content (#327); they are now just
 * notes in this respect.
 *
 * Children of a holder are ordinary content: `parentId` = the holder, role
 * primary, no `ownedByNoteId`, free to drag in and out. They are NOT
 * references — references (the chip block) keep their own grammar.
 *
 * - "container": holds content and IS a folder everywhere else (the view
 *   menu always shows, double-click opens, "folders first" sorts).
 * - "holder": holds content but keeps its own type — a note with children
 *   is still a note to every other feature.
 * - "leaf": holds nothing.
 *
 * To let another type hold content later (a PDF with notes under it, say),
 * flip its entry to "holder", then give its viewer a Contents section. The
 * drop rules, create target, paste, move route, view route, upload and
 * create routes, MCP and AI tools all read this table; the Finder layout
 * (`<id>:contents`) is type-independent. `pnpm containers:check` pins it.
 *
 * Pure — no Prisma, no React.
 */

import type { ContentType } from "./types";

export type HoldingPolicy = "container" | "holder" | "leaf";

/** Exhaustive on purpose: a new ContentType fails the type check until it is classified here. */
export const HOLDING_POLICY: Record<ContentType, HoldingPolicy> = {
  folder: "container",
  note: "holder",
  file: "leaf",
  html: "leaf",
  template: "leaf",
  code: "leaf",
  external: "leaf",
  chat: "leaf",
  visualization: "leaf",
  // A database has its OWN nesting grammar (promoted rows, nested tables
  // behind its chip — drop-rules.ts / move route); it does not hold content.
  data: "leaf",
  hope: "leaf",
  workflow: "leaf",
  // A shortcut is a pointer; a folder-shortcut forwards drops to its target
  // before this question is asked (shortcut-mirror.ts).
  shortcut: "leaf",
  // A Live Demo holds its site's files (and the resources its gateway may
  // use) but stays a demo everywhere else: its viewer is the site preview.
  demo: "holder",
  // A `.env` is a leaf: its entries are encrypted inside it, never children.
  env: "leaf",
};

/** The fields this module reads. */
export interface ContainerProbe {
  contentType: string | null | undefined;
}

function policyOf(contentType: string | null | undefined): HoldingPolicy {
  if (!contentType) return "leaf";
  return HOLDING_POLICY[contentType as ContentType] ?? "leaf";
}

/** Content that new items can be created in, pasted into and dropped into. */
export function canHoldContent(row: ContainerProbe): boolean {
  return policyOf(row.contentType) !== "leaf";
}

/** A holder that keeps its own type (a note with children is still a note). */
export function isHolderType(row: ContainerProbe): boolean {
  return policyOf(row.contentType) === "holder";
}

/** Every content type that can be a parent — for `contentType IN (…)` queries. */
export function holdingContentTypes(): ContentType[] {
  return (Object.keys(HOLDING_POLICY) as ContentType[]).filter(
    (type) => HOLDING_POLICY[type] !== "leaf",
  );
}

/** How refusals name a valid parent, generated from the table. */
export function holdingTypesPhrase(): string {
  const types = holdingContentTypes();
  if (types.length <= 1) return `a ${types[0] ?? "folder"}`;
  return `a ${types.slice(0, -1).join(", a ")} or a ${types[types.length - 1]}`;
}
