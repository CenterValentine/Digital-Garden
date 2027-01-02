/**
 * TipTap Schema Version Registry
 *
 * CRITICAL: Update this file whenever you modify TipTap schema
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * CONVENTIONAL VERSIONING RULES (Semantic Versioning)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Format: MAJOR.MINOR.PATCH
 *
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │ MAJOR (X.0.0) - BREAKING CHANGES                                        │
 * ├─────────────────────────────────────────────────────────────────────────┤
 * │ • Removes an extension                                                  │
 * │ • Renames node/mark types (e.g., internalLink → wikiLink)              │
 * │ • Changes required attribute types (e.g., level: string → number)      │
 * │ • Removes required attributes                                           │
 * │ • Changes node content rules                                            │
 * │ • TipTap core upgrade with breaking API changes                        │
 * │                                                                         │
 * │ ⚠️  Old exports CANNOT be imported without migration                    │
 * │ ⚠️  You MUST create migration in lib/domain/export/migrations.ts        │
 * └─────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │ MINOR (0.X.0) - NEW FEATURES (Backward Compatible)                     │
 * ├─────────────────────────────────────────────────────────────────────────┤
 * │ • Adds new extension                                                    │
 * │ • Adds new node/mark type                                               │
 * │ • Adds optional attributes                                              │
 * │ • Adds new marks to existing nodes                                      │
 * │ • TipTap core upgrade without breaking changes                          │
 * │                                                                         │
 * │ ✅ Old exports CAN still be imported (just don't have new features)     │
 * │ ✅ No migration required                                                 │
 * └─────────────────────────────────────────────────────────────────────────┘
 *
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │ PATCH (0.0.X) - BUG FIXES (No Schema Changes)                          │
 * ├─────────────────────────────────────────────────────────────────────────┤
 * │ • Fixes converter serialization bugs                                    │
 * │ • Improves export quality (no schema change)                            │
 * │ • Performance improvements                                              │
 * │ • Documentation updates                                                 │
 * │                                                                         │
 * │ ✅ Old exports work exactly the same                                     │
 * │ ✅ No migration required                                                 │
 * └─────────────────────────────────────────────────────────────────────────┘
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * EXAMPLES
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * MAJOR (Breaking):
 *   ❌ Rename node type: "internalLink" → "wikiLink"     (1.0.0 → 2.0.0)
 *   ❌ Remove extension: Delete callout                    (1.0.0 → 2.0.0)
 *   ❌ Change attr type: level: string → number           (1.0.0 → 2.0.0)
 *
 * MINOR (New Features):
 *   ✅ Add extension: New highlight mark                   (1.0.0 → 1.1.0)
 *   ✅ Add attribute: color?: string (optional)            (1.0.0 → 1.1.0)
 *   ✅ TipTap upgrade: 3.10.0 → 3.15.0 (compatible)        (1.0.0 → 1.1.0)
 *
 * PATCH (Bug Fixes):
 *   ✅ Fix bug: Callout exports with wrong syntax          (1.0.0 → 1.0.1)
 *   ✅ Optimize: Faster HTML conversion                    (1.0.0 → 1.0.1)
 *   ✅ Fix metadata: Tags missing color                    (1.0.0 → 1.0.1)
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * UPDATE CHECKLIST
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * [ ] 1. Update TIPTAP_SCHEMA_VERSION below
 * [ ] 2. Add entry to SCHEMA_HISTORY array
 * [ ] 3. Update converters (if schema changed)
 * [ ] 4. Create migration (if MAJOR bump)
 * [ ] 5. Run tests: pnpm test lib/domain/export
 * [ ] 6. Update getCurrentSchemaSnapshot() if needed
 *
 * See: docs/notes-feature/TIPTAP-SCHEMA-EVOLUTION-GUIDE.md
 */

export const TIPTAP_SCHEMA_VERSION = "1.23.0";

export interface SchemaVersion {
  version: string;
  date: string;
  changes: SchemaChange[];
  migrationsRequired: boolean;
}

export interface SchemaChange {
  type: "add" | "modify" | "remove" | "upgrade";
  target: "node" | "mark" | "extension" | "core";
  name: string;
  description: string;
  breaking: boolean;
  migrationsAvailable: string[];
}

/**
 * Complete history of schema changes
 *
 * When adding a new version:
 * 1. Add entry to SCHEMA_HISTORY
 * 2. Update TIPTAP_SCHEMA_VERSION above
 * 3. Create migration if breaking change
 * 4. Run tests: pnpm test lib/domain/export
 */
export const SCHEMA_HISTORY: SchemaVersion[] = [
  {
    version: "1.23.0",
    date: "2027-01-02",
    changes: [
      {
        type: "modify",
        target: "node",
        name: "promptInput",
        description:
          "The prompt block is now a chat: a window onto an AI conversation. Adds optional attrs `conversationId`, `chatTitle` and `height`; drops `maxResponseLength`, `snippetCategoryId`, `snippetId`, `isLoading` and `showContainer`, none of which did anything. Node name, `label`, `prompt` and `response` are unchanged, so old blocks load as they are. ⚠ Hocuspocus redeploy required after merge — an old server drops the new attrs, which disconnects a block from its chat (the chat itself is safe).",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.22.0",
    date: "2026-10-15",
    changes: [
      {
        type: "add",
        target: "mark",
        name: "comment",
        description:
          "Comment-thread anchor (`span[data-comment=<threadId>]`, class comment-mark). The mark carries ONLY the thread id; the discussion lives in Postgres (CommentThread / Comment) and resolved/active state is drawn as decorations. `excludes: \"\"` so threads may overlap; `inclusive: false`. Faithful server twin; stripped (text kept) at every markdown/HTML seam by stripCommentMarks; round-trips as CriticMarkup `{==passage==}{>>#id<<}`. Plan: COMMENTS-ANNOTATIONS-PLAN.md. ⚠ Hocuspocus redeploy required after merge — unsupported-content DROPS unknown marks, so an old server would strip every anchor on its next sanitize.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.21.0",
    date: "2026-10-08",
    changes: [
      {
        type: "remove",
        target: "node",
        name: "dailySummary / weeklySummary",
        description:
          "Removed `autoBorrowDurationMinutes` (data-auto-borrow-duration-minutes): Workplaces no longer gates opens, so there is nothing to borrow. MINOR, not MAJOR: ProseMirror builds attrs from the spec only, so documents and Y.Docs that still carry the attr load unchanged and simply drop it; no migration. ⚠ Hocuspocus redeploy after merge so the server schema stops declaring it.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.20.0",
    date: "2026-10-03",
    changes: [
      {
        type: "modify",
        target: "node",
        name: "wikiLink",
        description:
          "Optional `view` (data-view): how the link is displayed — \"chip\" (icon + title pill) or \"card\" (title + excerpt); absent = the plain text link, so existing links serialize byte-identically. The fourth display, the windowed note, is the `noteWindow` block; the hover chooser converts between the two (lib/domain/editor/link-views.ts). Attrs now come from one shared spec (wiki-link-attrs.ts) for the client and server nodes. ⚠ Hocuspocus redeploy required after merge (an old server schema drops the attr from live documents).",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "modify",
        target: "node",
        name: "noteWindow",
        description:
          "ServerNoteWindow.renderHTML now emits every attr as data-* (renderHTML ↔ parseHTML symmetric) so the window gets a pretty markdown form, `![[Title]]{#id …}`; the public renderer strips all but the title at its seam (`publicSafeNoteWindows`). No stored-attr change.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.19.0",
    date: "2026-09-30",
    changes: [
      {
        type: "modify",
        target: "node",
        name: "wikiLink",
        description:
          "Optional `anchor` (\"<kind>:<id>\", data-anchor) + `anchorLabel` (data-anchor-label): where inside the target a link points — first kind `annotation:<id>`, a reader highlight/note/bookmark (lib/domain/content/link-anchor.ts). Picked via the link menu's `[[Title#` step (Tab drills in); typed as `[[Title#^kind:id]]`. Absent renders nothing, so existing links serialize byte-identically. ⚠ Hocuspocus redeploy required after merge (an old server schema drops the new attrs from live documents).",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.18.0",
    date: "2026-09-25",
    changes: [
      {
        type: "add",
        target: "mark",
        name: "privateText",
        description:
          "Private (commented-out) inline text. Stays in the document for the author, stripped by stripPrivateContent at every AI, public-render and search-index seam. No attrs. Typed as `%%text%%` (Obsidian comment syntax), toggled with Cmd+/ on an in-paragraph selection; round-trips through markdown as `%%text%%`. Rendered faithfully (span[data-private=text]) on every surface — hiding is a JSON strip, never a blank render. ⚠ Hocuspocus redeploy required after merge.",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "add",
        target: "node",
        name: "privateBlock",
        description:
          "Private (commented-out) block wrapper, content block+. Same stripping contract as privateText. Typed as `%%` + Enter (opens) / `%%` + Enter inside (closes), toggled with Cmd+/ on a bare cursor or multi-block selection, or via /private; round-trips as a `%%` … `%%` fence via the privateBlock codec. ⚠ Hocuspocus redeploy required after merge.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.16.0",
    date: "2026-08-23",
    changes: [
      {
        type: "modify",
        target: "node",
        name: "noteWindow",
        description:
          "Reserved database targets (DATABASE-CONTENT-TYPE-PLAN B7/O16): nullable targetViewId + targetRowId attrs, defaulting null. Nothing renders them until Phase 2 — reserved now because a TipTap attr added later costs another version bump plus another Hocuspocus redeploy, and an un-redeployed collab server rewrites unknown content to unsupportedBlock. One node, four targets: note window (unchanged), whole database, one saved view, one embedded row page. renderHTML unchanged — ids never reach published HTML. ⚠ Hocuspocus redeploy required after merge.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.15.0",
    date: "2026-08-14",
    changes: [
      {
        type: "add",
        target: "node",
        name: "noteWindow",
        description:
          "Note Window block: atom node windowing another ContentNode's note content in place (view, edit, retarget, create). Attrs: targetContentId (nullable pointer), targetTitle (cached label), height, showBorder, plus base blockId/blockType. Per-instance retarget history lives OUTSIDE attrs in the host note's Y.Doc (blockNoteWindow:{blockId}) so it never travels with copy/paste. Server renderHTML emits a title-only placeholder — target UUID deliberately never reaches published HTML. No markdown codec: round-trips as dg-block fence.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.14.0",
    date: "2026-08-06",
    changes: [
      {
        type: "modify",
        target: "node",
        name: "heading",
        description:
          "Add optional `collapsed` boolean attr (default false) via DGHeading, the stored half of heading folds: a collapsed heading hides its following siblings up to the next heading of equal-or-higher rank. The fold range is derived per edit; only the boolean persists (and syncs in collaboration). data-collapsed is emitted only when true, so non-collapsed headings serialize byte-identically to 1.13.0. Heading anchor ids are deliberately NOT stored — they are live slugs derived from heading text (lib/domain/content/heading-ids.ts).",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "modify",
        target: "node",
        name: "wikiLink",
        description:
          "Add optional `headingSlug` attr (default null) for in-document heading links ([[#Heading]]). Carries the derived slug of the target heading; the heading-link-integrity extension rewrites it when the heading is renamed and decorates it broken (non-destructively) when no heading matches. Absent renders no attribute — existing links serialize byte-identically.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.13.0",
    date: "2026-07-25",
    changes: [
      {
        type: "add",
        target: "node",
        name: "wikiLink",
        description:
          "Add nullable `targetId` attr to wikiLink carrying the target's stable ContentNode id. The title was previously the only pointer, so renaming a note silently orphaned every inbound link (title-exact lookup missed, and the miss was a no-op). Resolution is now id-first with the title as fallback for links authored without one. Backward-compatible: existing nodes default targetId=null and render byte-identically; ID-less links self-heal on first successful click.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.12.0",
    date: "2026-06-11",
    changes: [
      {
        type: "add",
        target: "node",
        name: "audioEmbed",
        description:
          "Add nullable `contentId` attr to audioEmbed, mirroring the image node. Carries the ContentNode id of the embedded clip so audio usage is ref-countable (ContentLink audio-ref) and lifecycle-cleanable. Backward-compatible: existing nodes default contentId=null.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.11.0",
    date: "2026-05-23",
    changes: [
      {
        type: "add",
        target: "mark",
        name: "clozeDeletion",
        description:
          "Inline mark wrapping text marked for cloze deletion. Attrs: ordinal (1-indexed) and hint. Cmd+Shift+C wraps selection with the next available ordinal. extractClozeCards consumes the mark to generate one sibling Flashcard per ordinal (Session 3A).",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.10.0",
    date: "2026-05-23",
    changes: [
      {
        type: "add",
        target: "node",
        name: "audioEmbed",
        description:
          "Atom block that embeds an uploaded audio file with an inline player. Empty state shows a file picker / drop zone; on upload, attrs are populated with src/filename/duration/mimeType/fileSize. autoplayOnFlip attribute is consumed by FlashcardReviewOverlay in Phase 2.",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.9.0",
    date: "2026-05-22",
    changes: [
      {
        type: "add",
        target: "mark",
        name: "flashcardSelect",
        description:
          "Inline mark applied to a passage that becomes one side of a flashcard. Paired by cardSetId; server variant emits a bare span so the highlight is stripped from public HTML. Drives the text-selection-to-flashcard slash workflow (Epoch 19, Sprint 8).",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.8.0",
    date: "2026-05-21",
    changes: [
      {
        type: "add",
        target: "node",
        name: "flashcardEmbed",
        description:
          "Reference-only TipTap block embedding a global FlashcardDeck or card subset. Stores { deckId, cardIds?, defaultMode } as attrs; card content stays in the global flashcards DB. Drives in-block flip preview + Play overlay (Epoch 19, Sprint 4).",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.7.0",
    date: "2026-05-03",
    changes: [
      {
        type: "modify",
        target: "node",
        name: "image",
        description: "Added optional wrap ('inline'|'left'|'right') and size ('s'|'m'|'l') attrs for float-based text wrapping",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "modify",
        target: "node",
        name: "cardPanel",
        description: "Added optional wrap and size attrs for float-based text wrapping",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "modify",
        target: "node",
        name: "excalidrawBlock",
        description: "Added optional wrap and size attrs for float-based text wrapping",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "modify",
        target: "node",
        name: "mermaidBlock",
        description: "Added optional wrap and size attrs for float-based text wrapping",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "modify",
        target: "node",
        name: "personCard",
        description: "Added optional wrap and size attrs for float-based text wrapping",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "modify",
        target: "node",
        name: "postCard",
        description: "Added optional wrap and size attrs for float-based text wrapping",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "modify",
        target: "node",
        name: "statBlock",
        description: "Added optional wrap and size attrs for float-based text wrapping",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.6.0",
    date: "2026-05-01",
    changes: [
      { type: "add", target: "node", name: "gallery", description: "Image gallery block — grid/masonry/carousel layouts (W2)", breaking: false, migrationsAvailable: [] },
      { type: "add", target: "node", name: "heroImage", description: "Full-width banner with headline, subheadline, and CTA (W2)", breaking: false, migrationsAvailable: [] },
      { type: "add", target: "node", name: "postCard", description: "Single blog post preview card (W3)", breaking: false, migrationsAvailable: [] },
      { type: "add", target: "node", name: "projectCard", description: "Project showcase card with tech stack and links (W3)", breaking: false, migrationsAvailable: [] },
      { type: "add", target: "node", name: "recentPosts", description: "Dynamic list of recent posts from a publishing path (W3)", breaking: false, migrationsAvailable: [] },
      { type: "add", target: "node", name: "timeline", description: "Chronology of events — 10 visual variants (W4)", breaking: false, migrationsAvailable: [] },
      { type: "add", target: "node", name: "statBlock", description: "Single metric display with optional animation (W4)", breaking: false, migrationsAvailable: [] },
      { type: "add", target: "node", name: "metricsStrip", description: "Horizontal row of multiple KPIs (W4)", breaking: false, migrationsAvailable: [] },
      { type: "add", target: "node", name: "processSteps", description: "Step-by-step process list — 6 variants (W4)", breaking: false, migrationsAvailable: [] },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.5.0",
    date: "2026-05-01",
    changes: [
      {
        type: "add",
        target: "node",
        name: "tableOfContents",
        description:
          "Atom block that auto-generates a navigable TOC from document headings; live-updating in the editor via ProseMirror plugin",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "add",
        target: "node",
        name: "pullQuote",
        description:
          "Styled quote block with 7 visual variants (bordered, card, featured, pullquote, minimal, attribution, default)",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.4.0",
    date: "2026-04-30",
    changes: [
      {
        type: "add",
        target: "node",
        name: "pullQuote",
        description: "Placeholder entry — superseded by 1.5.0",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.3.0",
    date: "2026-04-29",
    changes: [
      {
        type: "add",
        target: "node",
        name: "stopwatch",
        description:
          "Document-local stopwatch block with persisted elapsed time, laps, and style variants",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.2.0",
    date: "2026-04-28",
    changes: [
      {
        type: "add",
        target: "node",
        name: "habitTracker",
        description:
          "Document-local habit tracking block with preset-driven monthly, weekly, and streak layouts",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.1.0",
    date: "2026-04-26",
    changes: [
      {
        type: "add",
        target: "node",
        name: "unsupportedBlock",
        description:
          "Safety block that preserves deprecated or unavailable block nodes without blocking document load",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "add",
        target: "node",
        name: "unsupportedInline",
        description:
          "Inline safety node that preserves unavailable inline content when the active schema cannot load it directly",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  {
    version: "1.0.0",
    date: "2026-01-26",
    changes: [
      {
        type: "add",
        target: "node",
        name: "wikiLink",
        description: "Obsidian-style [[links]] with target and display text",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "add",
        target: "node",
        name: "tag",
        description: "#tag nodes with ID, color, and metadata",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "add",
        target: "node",
        name: "callout",
        description: "Obsidian-style callouts with type and title",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "add",
        target: "extension",
        name: "TaskList",
        description: "Task list with checkboxes",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "add",
        target: "extension",
        name: "Table",
        description: "Basic table support",
        breaking: false,
        migrationsAvailable: [],
      },
      {
        type: "upgrade",
        target: "core",
        name: "@tiptap/core",
        description: "TipTap v3.15.3",
        breaking: false,
        migrationsAvailable: [],
      },
    ],
    migrationsRequired: false,
  },
  // Add new versions here...
  // Example:
  // {
  //   version: "2.0.0",
  //   date: "2026-02-01",
  //   changes: [
  //     {
  //       type: "modify",
  //       target: "node",
  //       name: "wikiLink",
  //       description: "Added 'resolved' boolean attribute",
  //       breaking: false,
  //       migrationsAvailable: [],
  //     },
  //   ],
  //   migrationsRequired: false,
  // },
];

/**
 * Get current schema version
 */
export function getCurrentSchemaVersion(): string {
  return TIPTAP_SCHEMA_VERSION;
}

/**
 * Check if a schema version is compatible with current version
 *
 * Compatible = Same major version
 * Incompatible = Different major version (breaking changes)
 */
export function isCompatibleVersion(version: string): boolean {
  const [currentMajor] = TIPTAP_SCHEMA_VERSION.split(".").map(Number);
  const [targetMajor] = version.split(".").map(Number);

  return currentMajor === targetMajor;
}

/**
 * Get required migrations for upgrading from old version to current
 *
 * Returns only breaking changes that require migration
 */
export function getRequiredMigrations(fromVersion: string): SchemaChange[] {
  const changes: SchemaChange[] = [];

  for (const historyEntry of SCHEMA_HISTORY) {
    if (compareVersions(historyEntry.version, fromVersion) > 0) {
      changes.push(...historyEntry.changes.filter(c => c.breaking));
    }
  }

  return changes;
}

/**
 * Get all changes between two versions
 */
export function getChangesBetween(
  fromVersion: string,
  toVersion: string
): SchemaChange[] {
  const changes: SchemaChange[] = [];

  for (const historyEntry of SCHEMA_HISTORY) {
    if (
      compareVersions(historyEntry.version, fromVersion) > 0 &&
      compareVersions(historyEntry.version, toVersion) <= 0
    ) {
      changes.push(...historyEntry.changes);
    }
  }

  return changes;
}

/**
 * Compare semantic versions
 *
 * Returns:
 * - Positive number if v1 > v2
 * - Negative number if v1 < v2
 * - Zero if v1 === v2
 */
function compareVersions(v1: string, v2: string): number {
  const [major1, minor1, patch1] = v1.split(".").map(Number);
  const [major2, minor2, patch2] = v2.split(".").map(Number);

  if (major1 !== major2) return major1 - major2;
  if (minor1 !== minor2) return minor1 - minor2;
  return patch1 - patch2;
}

/**
 * Get schema snapshot for current version
 *
 * Lists all supported node types, marks, and extensions
 */
export function getCurrentSchemaSnapshot() {
  return {
    version: TIPTAP_SCHEMA_VERSION,
    nodes: [
      // StarterKit nodes
      "doc",
      "paragraph",
      "text",
      "heading",
      "bulletList",
      "orderedList",
      "listItem",
      "codeBlock",
      "blockquote",
      "horizontalRule",
      "hardBreak",

      // Table nodes
      "table",
      "tableRow",
      "tableCell",
      "tableHeader",

      // Task list nodes
      "taskList",
      "taskItem",

      // Custom nodes
      "image",
      "wikiLink",
      "tag",
      "personMention",
      "callout",
      "sectionHeader",
      "cardPanel",
      "blockDivider",
      "accordion",
      "columns",
      "column",
      "blockColumns",
      "blockColumn",
      "tabs",
      "tabPanel",
      "listContainer",
      "textInput",
      "selectInput",
      "checkboxInput",
      "dateInput",
      "numberInput",
      "ratingInput",
      "promptInput",
      "timestamp",
      "dailySummary",
      "weeklySummary",
      "habitTracker",
      "stopwatch",
      "pullQuote",
      "tableOfContents",
      // Publishing blocks (W2–W4)
      "gallery",
      "heroImage",
      "postCard",
      "projectCard",
      "recentPosts",
      "timeline",
      "statBlock",
      "metricsStrip",
      "processSteps",
      "flashcardEmbed",
      "noteWindow",
      "audioEmbed",
      "privateBlock",
      "unsupportedBlock",
      "unsupportedInline",
    ],
    marks: [
      // StarterKit marks
      "bold",
      "italic",
      "strike",
      "code",
      "link",
      "aiHighlight",
      "flashcardSelect",
      "clozeDeletion",
      "privateText",
      "comment",
    ],
    extensions: [
      "StarterKit",
      "CodeBlockLowlight",
      "Placeholder",
      "TaskList",
      "TaskItem",
      "Link",
      "Table",
      "CharacterCount",
      "EditorImage",
      "WikiLink",
      "Tag",
      "PersonMention",
      "Callout",
      "AiHighlight",
      "SectionHeader",
      "CardPanel",
      "BlockDivider",
      "Accordion",
      "Columns",
      "BlockColumns",
      "Tabs",
      "ListContainer",
      "TextInput",
      "SelectInput",
      "CheckboxInput",
      "DateInput",
      "NumberInput",
      "RatingInput",
      "PromptInput",
      "Timestamp",
      "Stopwatch",
      "DailySummary",
      "WeeklySummary",
      "HabitTracker",
      "FlashcardEmbed",
      "NoteWindow",
      "AudioEmbed",
      "FlashcardSelect",
      "ClozeDeletion",
      "PrivateText",
      "PrivateBlock",
      "UnsupportedBlock",
      "UnsupportedInline",
    ],
  };
}
