---
date: 2026-12-02
order: 3
---

## December 2, 2026 — Charters hold content

Branch `feat/charter-nesting` (worktree `.claude/worktrees/charter-nesting`). No migration, no TipTap change.

### Shipped
- Drop / create / paste inside a charter note; children are ordinary primary content (`parentId` = charter), free to drag in and out.
- Collapsible "Contents" section (the folder view) under a folder's notes (default open) and a charter's body (default collapsed), remembered per item.
- Set View on a charter's context menu; the charter's view lives in its own `FolderPayload`.

### Owner smoke (pending)
- [ ] Right-click a charter → Add → Note: the note appears nested under the charter.
- [ ] Drag a note onto the middle of a charter row: it highlights and the note nests; drag it back to a folder: it leaves.
- [ ] Open a charter: a collapsed "Contents" bar under the body; open it → children in list view; switch to Kanban → persists on reload.
- [ ] Open a folder: notes bar on top, Contents open below; collapse Contents → the notes take the panel.
- [ ] Unmark a charter that holds items: the items stay under it and can be dragged out.
- [ ] Kanban: each card is one even surface — no darker box behind the title; an empty note shows no blank line.
- [ ] With a folder open in any view, rename / move / delete one of its items from the tree: the view updates within a few seconds, without flashing "Loading".
- [ ] Open a database: one "View as" button at the right of the view tabs; click it → the same icon strip folders use.
- [ ] Pick Kanban on a table with a Status column → a "Kanban" tab opens grouped by status; drag a card to another column → the cell changes in Grid.
- [ ] Pick Kanban again from Grid → it reopens the same Kanban tab (no second one); your Grid view is unchanged.
- [ ] Pick Dashboard → one tile per row with its fields; drag and resize a tile, reload → it stays put.
- [ ] Pick Canvas → one node per row; drag a node, reload → it stays; a relation to rows of the same table draws as a labelled arrow.
- [ ] View as on a Kanban: the panel shows Group by (only Status/Select/Checkbox columns, with their types) and Card fields; tick fields → cards show exactly those, drag to reorder; Automatic resets.
- [ ] Gallery shows Cover (File/URL columns); Dashboard shows Tile fields; Canvas shows Lines from (its relation columns).
- [ ] Option order in the column editor = Kanban column order; the dashed "No ‹column›" row places the no-value column; hide/unhide a Kanban column from its header.
