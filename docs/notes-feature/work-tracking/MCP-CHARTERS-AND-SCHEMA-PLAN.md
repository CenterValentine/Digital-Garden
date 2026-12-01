---
title: MCP — charters and schema editing
status: in-progress (A1–A4 and B add-half built 2026-12-01; rename/remove waits on #306)
created: 2026-11-24
depends_on:
  - PR #306 (feat/column-changes-ledger-marker — `planColumnChanges`, rename/remove)
related:
  - MCP-PLAN.md (§3.3 prompts)
  - MCP-DATABASE-REACH-PLAN.md (§2.8 delete consent, §4 capabilities)
  - EXTRACTION-TO-DATABASE-PLAN.md (quests, master ledgers, O4 no-retype)
---

# MCP — charters and schema editing

Two gaps in the garden's MCP server, planned together because the second one closes a loop the first one opens:

- **A. Charters.** The `charter` prompt returns the compiled text, but none of the runtime that makes a charter a *recurring* procedure: no sitting continuity, no resolved reference manifest, no schema preflight. Prompts are also user-picked, so an unattended agent (a scheduled routine) cannot load a charter at all.
- **B. Column editing.** MCP can read a database's schema and write rows and notes, but it cannot add, rename or remove a column. So when a charter's preflight finds a missing column, an MCP client can report it but cannot fix it, even when the user asks it to.

The guiding test for every item: **who runs the turn?** Over MCP, the client does. Anything that depends on the garden seeing the whole turn (checkpoint gate, phase-by-phase disclosure, model choice) stays in-app. What crosses is **durable state** and **better text**.

---

## Part A — Charters over MCP

### A1. A charter is impossible to overlook on every read path (owner, 2026-11-24)

The failure to design against: a model meets a charter, treats it as an ordinary note, summarises it or improvises around it, and never follows it. A separate `garden_charter` tool does not prevent that, because the model reaches charters through `garden_search` and `garden_read` and has no reason to look for another tool. So **`garden_read` is where the charter is recognised**, and every path that can lead to a charter marks it.

**1. The default read of a charter IS the compiled charter.** No opt-in part. `garden_read` on a charter (note or folder; folders can be charters, `lib/domain/ai/charters/registry.ts`) returns, by default:

- `kind: "charter"` and a banner as the **first line of the text**: `CHARTER — "<title>": the user's operating procedure for a recurring task. Follow it: standing rules always, phases in order. Do not summarise it or improvise around it.`
- the description, the compiled standing rules and phases (`renderCharter`, `lib/domain/mcp/prompts.ts`), the reference manifest (A2) and the preflight (A3).

The raw note, which is what an *editor* of the charter needs (and the `updatedAt` that `garden_write_note` replace requires), is the opt-in: `parts: ["source"]`. Reading a charter in order to change it is the deliberate act; reading it in order to follow it is the default.

**2. Both channels carry it.** Claude Code renders only `structuredContent` when a result has one (see memory `reference_mcp_claude_code_shows_only_structured_content`). The banner, `kind` and the compiled charter go in the text block **and** in `structuredContent.charter = { banner, description, phases[], manifest[], preflight }`. A marker in one channel only is a marker some clients never show.

**3. Every way of finding it marks it.**

| Path | Mark |
|---|---|
| `garden_search` hits | `charter: true` on the hit, and the title shown as `CHARTER · <title>`; `types: ["charter"]` filter |
| `garden_list_tree` | same flag and label on charter nodes |
| A note or charter that links to a charter | the manifest / link list marks it `SUB-CHARTER` with the instruction to read and follow it (in-app already does this) |
| A database that is a charter's ledger | its schema read names the charter (the ledger marker from PR #306 already prints this in the schema digest) |
| Server instructions | one line: items marked CHARTER are the user's procedures; when one is involved, read it with `garden_read` and follow it |

**4. Gate it.** `mcp:surface:check` (or `mcp:smoke`) asserts that a fixture charter returns the banner and `kind: "charter"` in **both** channels from `garden_read`, and the flag from `garden_search` and `garden_list_tree`. Mutation-test it: delete the structured copy and the gate must fail.

**`garden_charter` as an alias (optional).** Fine to add as a thin list/load alias over the same renderer for clients that browse tools by name. It is a convenience, not the guarantee; the guarantee is that `garden_read` cannot return a charter that looks like a note.

The `charter` prompt stays for people who pick it from a menu, and calls the same renderer.

### A2. A reference manifest phrased for MCP

Today `resolveCharterReferenceContext` (`app/api/ai/chat/route.ts`) both **resolves** links and **phrases** them in in-app tool names (`query_database databaseId`, `read_content`, `read_folder_context`). It also promises reach the MCP token does not grant ("reachable in this charter's runs without a mention").

Split it:

- **resolve** → `lib/domain/ai/charters/references.ts`: link → `{ id, kind: database | folder | note | sub-charter | missing, column? }`. Pure apart from the lookups; shared by both surfaces.
- **phrase** → one renderer per surface. The MCP renderer names `garden_query_rows` / `garden_read`, gives `garden://database/{id}` resource URIs, and marks links **outside this token's scope** without giving their id (the title is already in the charter's own text).

The same split the column describer already follows: one source, phrased per audience.

`Ingest in full: [[X]]` lines become resource URIs in the manifest, not embedded rows: the client decides what to attach (principle 3: AI context is the user's money).

### A3. Schema preflight, MCP variant

The in-app line (`CHARTER_SCHEMA_PREFLIGHT`) says "STOP and offer to create or link it". With no user present, that stalls an unattended run. MCP variant:

> Before acting: check the manifest for databases or columns marked missing. If a user is present, tell them what is missing and, if they ask, add it with `garden_change_columns` (Part B). If no user is present, record what is missing in the quest log and end the sitting. Never invent a substitute or bookkeeping column.

The wording is the mechanism, so it gets pinned as source text in a gate (B7).

### A4. `garden_record_sitting` — one call at the end of a run

No open/close pair: a stateless server cannot clean up a sitting a crashed routine never closed. The quests design already treats sittings as stamps on rows and counters, not as stored records of their own (`lib/domain/ai/quests.ts`).

- Input: charter id, quest label, items processed this sitting, optional tokens and cost.
- The server finds or creates the quest (idempotent by label against the master ledger), increments counters **on the server** (atomic, so two clients running the same quest do not clobber each other), stamps `Last sitting`, and derives `Qualified` from the quest ledger's rows. Never accept a value the model asserts.
- Item rows go through the existing `garden_insert_rows` / `garden_update_rows`. One write path for rows (`mcp:surface:check` §C).
- Capability: `garden:write-rows`. First-ever sitting needs the master ledger created; that needs `garden:write-files`, otherwise refuse with "run this charter once in the garden first".

### A5. Deliberately not ported

| In-app behaviour | Why not over MCP |
|---|---|
| Checkpoint gate | The server sees one call at a time and never sees the client's own web research. Porting it would only look like enforcement. |
| Checkpoint tool / Run Ledger note | `garden_write_note` already appends by default; the markdown Run Ledger is being superseded by quest ledgers (P4b). |
| Phase-by-phase disclosure, model directives | The client manages its own context and model. |
| Output directives ("under this chat") | They are relative to a chat. |
| Embedding ingested databases | Replaced by resource URIs (A2). |

---

## Part B — Column editing over MCP

### B1. What exists

| Piece | Where | State |
|---|---|---|
| Add columns (proposal + review card) | `propose_database_columns`, `lib/domain/ai/tools/data-tools.ts` | main — **validation is inline in the tool's `execute`** |
| Select options (proposal + review card) | `propose_column_options`, same file | main |
| Rename / remove planner | `planColumnChanges`, `lib/domain/data/column-changes.ts` | **PR #306, open** |
| Writes | `createColumn` / `createRelationPair` / `updateColumn` / `softDeleteColumn` / `restoreColumn`, `lib/domain/data/server/mutations.ts` | main |
| Grid route | `app/api/content/data/[id]/columns/route.ts` | main |
| Schema permission | `canAlterSchema(level)` (owner only), `lib/domain/data/server/access.ts` | main |
| Per-table AI policy | `DataPayload.aiPolicy`, `lib/domain/data/ai-policy.ts` — a Json bag designed to gain keys without a migration | main (`delete` key only) |

### B2. Rules carried over unchanged

- **No retype** (plan O4). `updateColumn` has no `type` parameter. The honest path is add a column, move values with `garden_update_rows`, then remove the old one. The tool description says so.
- **Owner only** (`canAlterSchema`), checked after the token's capability and scope.
- **System columns of charter ledgers are locked** (`config.system`). Refused at plan time, named in the result.
- **Query databases have no schema to edit.**
- **User-initiated only** (owner directive 2026-10-16, PR #306). Noticing that a column looks redundant, misnamed, empty or out of order is not a reason to call the tool; the model says so in prose. Reordering in particular happens only when the user asks for it. Never re-propose a change the user rejected. Same wording as the in-app tools, pinned as source text.

### B3. One shared planner (prerequisite refactor)

Pull the add-validation out of `propose_database_columns.execute` into a pure **`planColumnAdds`** beside #306's `planColumnChanges`:

- de-duplicate names; report columns already present (and type mismatches) instead of failing
- `checkProposedColumn` (description required; select / multiSelect / status need options)
- relation target must exist; lookup / rollup must read through a relation on the table or in the same plan

The in-app tool and the MCP tool both call the planners. The surfaces differ only in how consent is collected (card vs policy + elicitation), never in what counts as a valid change.

### B4. The tool: `garden_change_columns`

A flat object, as `mcp:surface:check` §A requires (no top-level union):

| Field | Meaning |
|---|---|
| `databaseId` | id or exact title |
| `add[]` | `{ name, type, description, options?, target?, through? }` (the in-app proposal shape: the shared `proposedColumn` schema, description REQUIRED) |
| `rename[]` | `{ column, to }` |
| `describe[]` | `{ column, description }` (overwrites; an empty string clears) |
| `options[]` | `{ column, add?: [...], rename?: [{ from, to }] }` (select-family only) |
| `move[]` | `{ column, after?, before? }`: place a column relative to another (one of the two) |
| `remove[]` | `{ column }` (soft delete, restorable) |

**Descriptions (owner, 2026-11-24).** A column the AI adds must carry a description, on MCP exactly as in chat: it is what tells later runs what the column holds and where its values come from. (The grid does not require one; the rule is for AI-added columns.) Descriptions stay editable afterwards through `describe[]`.

**Omitted means unchanged (owner, 2026-11-24).** Nothing the caller leaves out is written: a column not named in `describe[]` keeps its description, a column not named in `move[]` keeps its position, and new columns go at the end. Moving a column is a specific user request, never something the model does on its own initiative to tidy up; the user-initiated wording (B2) names it explicitly.

`move[]` is relative, not an index: "put Salary after Company" still means the same thing if someone else reorders other columns in the meantime. Positions are fractional keys, so a move rewrites one column (`updateColumn({ position })`).
| `mode` | `"plan"` (default) or `"apply"` |
| `expectSchema` | required for `apply`: the fingerprint from `plan` or from `garden_read` |

`column` accepts an id or a name. An id is preferred because it survives a rename.

### B5. Verification (the core of this part)

Three checks, each with a single job:

1. **Plan before apply.** `mode: "plan"` writes nothing and returns exactly what the planners decided: each change as `will_apply` / `already_present` / `refused` (with the reason), plus the current **schema fingerprint**. The client can show this to the user before anything happens.
2. **Apply only against the schema you saw.** `apply` requires `expectSchema`. If the schema changed since (the user edited the grid, another client ran), refuse with the new fingerprint. This is the column version of `garden_update_rows`' required `expect`. The fingerprint (`lib/domain/data/schema-fingerprint.ts`) covers only what a plan's decisions depend on: which columns exist, their exact names and types, whether they are primary or locked, a relation's target table, and select options' ids and labels. It leaves out descriptions (overwritable), positions (moves are relative), and option colours, groups and order (display only), so none of those ever refuses an apply. It is table-wide: another client's edit to a column the plan does not touch still refuses, and the client re-plans (cheap: `plan` writes nothing). Accepted for v1; precision per touched column would let an add land beside a rename it never saw. `garden_read` on a database starts returning it too.
3. **Report what is actually in the database.** The `apply` result is the schema **re-read from the database after the writes**, not an echo of the input, plus a per-change outcome: `applied` / `refused` / `held` (waiting for consent) / `failed`. Partial success is stated plainly, never rounded up to success.

Plus one impact check for renames: picker-made column links (`[[Jobs#Status]]` with a `column:<id>` anchor) survive a rename because they point at the id. **Hand-typed links that carry only the name break.** The plan/apply result lists the notes and charters whose column links resolve by the old name, so the user can see what a rename touches. (If this turns out to be expensive, ship it as a follow-up; it is reporting, not a guard.)

**Closing the charter loop:** after an apply, `garden_read parts:["charter"]` re-resolves the manifest. The column that was marked missing now resolves, which is how the client confirms that the preflight is satisfied. No separate verify tool.

### B6. Consent

| Change | Default | Why |
|---|---|---|
| add, describe, add option | applies at once, inbox notice | Purely additive; easy to undo |
| rename, rename option | follows `aiPolicy.schema` | Reversible, but it changes what people and links see |
| remove | follows `aiPolicy.schema` | Soft delete, but hides data and breaks name-only links |

`aiPolicy.schema: "confirm" | "allow" | "deny"` is a new key in the existing bag (no migration), with the same meanings as `aiPolicy.delete`:

- **confirm** (default): ask through MCP elicitation when the client supports it. If it cannot ask, the change is **held** and named in the result.
- **allow**: apply at once, with an inbox notice and an undo hint.
- **deny**: refuse, naming the setting.

The setting lives in the database's settings next to the delete policy.

### B7. Gates

- **`mcp:surface:check`**: add `garden_change_columns` to `WRITE_TOOLS` with its capability; assert the capability check comes first, that it calls `planColumnAdds` / `planColumnChanges` (no second validator), and that writes go through `mutations.ts`.
- **`column:changes:check`**: cover `planColumnAdds`; pin the user-initiated wording in the MCP tool description as it already does for the in-app one; pin the A3 preflight variant.
- **Fingerprint**: unit-style fixture in the same gate — any change to a live column's id, name, type, options or deleted state changes the hash, and reordering does not.
- Mutation-test each new guard (system column, owner-only, stale fingerprint, retype refused, held-on-no-elicitation).

---

## Decisions for the owner

*Built 2026-12-01 on the recommended defaults: D1 new `garden:write-schema`; D2 adds/describe/options/move apply at once; D3 yes (kept out of the relation walk); D4 not taken.*

*Owner, 2026-12-01 (supersedes B4's `rename[]`/`remove[]` and B6's `aiPolicy.schema`): renaming is allowed; MCPs may delete columns; renames and deletes are ISOLATED actions — separate tools (`garden_rename_columns`, `garden_delete_columns`) behind their own grant, never reachable through ordinary column writing, each carrying the user's request. Users protect individual columns from AI change (`config.protected`), which every AI planner refuses. The new-quest race is fixed last.*

- **D1 — Capability for column editing.** Recommended: a new **`garden:write-schema`**. Changing the schema is a different kind of consent from filling cells, and a token that "fills this one ledger" must not gain it silently. Cost: existing tokens get a refusal naming the grant until the user mints a new token (Settings → MCP) or reconnects through OAuth consent. `scopes_supported` updates on its own; `mcp:oauth:check` may need its pin updated. The alternative (reuse `garden:write-files`) avoids re-consent but widens every existing write-files token.
- **D2 — Consent split (B6).** Adds applying without asking is the recommendation. The stricter option: everything follows `aiPolicy.schema`.
- **D3 — Ledger scope.** If a charter is in a token's scope, is its own master ledger (`metadata.masterLedgerId`) in scope too? Recommended yes: the ledger belongs to the charter. Otherwise `garden_record_sitting` refuses and names the ledger's folder.
- **D4 — Column authorship (optional, later).** Rows track `draftedBy`, so an assistant can delete its own rows without asking. The same for columns would need `DataColumn.draftedBy`, which is a migration. Not needed for v1.

---

## Order of work

1. Merge **PR #306** (owner smoke pending). Part B depends on `planColumnChanges`.
2. **B3** extract `planColumnAdds`; in-app tool switches to it, behaviour unchanged (gate green before and after).
3. **B4–B6** `garden_change_columns` with plan / apply / fingerprint, `aiPolicy.schema`, D1 capability. **B7** gates.
4. **A2** split resolve and phrase; **A1** charters unmissable on read / search / tree, in both channels, with the gate; **A3** preflight variant pointing at B4.
5. **A4** `garden_record_sitting` (after D3).

Deploy: Vercel only. No Hocuspocus redeploy. No migration unless D4 is taken.

## Smoke lines (carry into the PR)

- [ ] **Smoke:** from Claude Code, `garden_read` a charter with no `parts` → the visible result opens with the CHARTER banner and the compiled phases, not the raw note
- [ ] **Smoke:** `garden_search` for a word in a charter's title → the hit is labelled `CHARTER ·` and flagged
- [ ] **Smoke:** `garden_read` a charter with `parts: ["source"]` → the raw note and its `updatedAt`, ready for `garden_write_note` replace

- [ ] **Smoke:** a token without `garden:write-schema` calls `garden_change_columns` → refusal names the grant
- [ ] **Smoke:** `plan` adding a column that already exists → `already_present`, nothing written
- [ ] **Smoke:** edit the grid between `plan` and `apply` → `apply` refused with the new fingerprint
- [ ] **Smoke:** rename a column on a table with `aiPolicy.schema = confirm` from a client without elicitation → change `held`, schema unchanged
- [ ] **Smoke:** retype request → refused with the add / move / remove path in the message
- [ ] **Smoke:** a charter whose manifest marks `[[Jobs#Stage]]` missing → user asks, client adds it → `garden_read parts:["charter"]` now resolves it
- [ ] **Smoke:** scheduled routine finds a missing column → records it in the quest log and ends the sitting; schema unchanged
