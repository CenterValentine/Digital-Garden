---
date: 2026-12-02
order: 1
---

## December 2, 2026 (night) — Every note holds content; the trash works again

Branch `feat/note-nesting` (worktree `.claude/worktrees/note-nesting`). Plan + every finding: [NOTE-NESTING-PLAN.md](NOTE-NESTING-PLAN.md). No migration, no TipTap change → no Hocuspocus redeploy.

### Shipped
- **Trash works on subtrees.** Delete stamps the item and everything inside it with one instant; restore brings back exactly that; purge removes the subtree in one statement, rows before blobs. The nightly purge had failed since ~Jan (prod: 463 rows past the window) on the parent→child FK, deleting file blobs before the failing row delete.
- **Every note holds content** (`lib/domain/content/containers.ts`): drop, "+ New", paste, Add inside, move, uploads, MCP and AI tools. A note holding nothing yet nests a drop after a 600 ms hover (arming fill); the preview is always where the item lands.
- A note's **Contents** section shows once it holds something (collapsed). **Duplicate** asks: only the item, or with everything inside.
- AI: every note read lists what the note holds (live, no model call); the context refresh reaches notes' children; charter quest artifacts home inside the charter.
- **Icons:** folders take custom icons (view icons carried over); documents never do, and each kind (Word, Excel, PowerPoint, PDF, Markdown, text, code…) has its own glyph and tint.
- #327 follow-ups: Add › document inside a charter no longer 400s; moved / re-viewed items no longer re-read stale for 30 s.

### Owner smoke (pending)
- [ ] Select a note, press "+" → New note: it lands inside the selected note. Select a PDF, press "+": it lands beside the PDF (in its folder).
- [ ] Drag a note slowly onto the middle of a note that holds nothing: a line shows beside, the row fills, then highlights; release → nested. Release before the fill completes → placed beside.
- [ ] Drag onto a note that already holds items, or onto a folder: it highlights at once. Drag onto a file's middle: only a line, never a highlight; it lands beside.
- [ ] Open a note that holds items: a collapsed "Contents" bar under the body; a note holding nothing shows no bar. Drop the first item into a note while it's open → the bar appears.
- [ ] Right-click a note → Add → Word document: created inside the note.
- [ ] Duplicate a note that holds items → the dialog defaults to "Only this item"; both choices do what they say.
- [ ] Delete a note that holds items → the dialog says how many go with it; Settings → Trash shows one entry "with N items inside"; Restore → all of it back, nested.
- [ ] Search for a word in a child of a trashed note → not found; restore → found.
- [ ] Right-click a folder → Change Icon works; a gallery/kanban folder keeps its old icon (after the backfill); switching its view no longer changes the icon.
- [ ] A Word file, an Excel file, a PowerPoint, a PDF and a note side by side: five different icons; no Change Icon on the documents.
- [ ] Ask the chat about a note that holds items ("what's under this note?"): it lists them without opening each.
- [ ] Change a note's Contents view to Kanban, reopen within 30 s → Kanban (not the old view).

### Owner-run after deploy (prod)
1. `DATABASE_URL=… npx tsx scripts/trash-subtree-backfill.ts`: read the dry run. **It lists what the next nightly purge will permanently delete** (~463 trashed items plus everything under them); restore anything you want first, then `--apply`.
2. `DATABASE_URL=… npx tsx scripts/backfill-folder-view-icons.ts` → `--apply`.
