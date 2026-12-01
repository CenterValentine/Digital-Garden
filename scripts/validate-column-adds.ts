/**
 * CI gate: ONE planner decides which columns may be added to a database
 * (MCP-CHARTERS-AND-SCHEMA-PLAN §B3), and the schema fingerprint refuses
 * exactly the applies a plan could not have survived (§B5.2).
 *
 * Three parts, no database:
 *   A. the PURE planner (`planColumnAdds`) — the "ensure it has" diff drops
 *      present columns instead of refusing them; the first problem in
 *      proposal order refuses the whole plan; each refusal names its kind
 *      and the column it is about; relation targets are judged only through
 *      the caller's lookup; `relationTargetsToResolve` asks for exactly the
 *      targets the planner would consult.
 *   B. the WIRING, by source scan — chat's `propose_database_columns` calls
 *      the planner and keeps no inline copy of the diff, so the MCP tool
 *      that lands next (§B4) cannot drift from it.
 *   C. the FINGERPRINT (`schemaFingerprint`) — every edit a plan depends on
 *      (exact names, types, primary, locked, relation target, option ids
 *      and labels, columns added or deleted) changes it; every edit it does
 *      not (order, positions, descriptions, option colour / group / order,
 *      a column that stays deleted) leaves it alone; restore undoes delete.
 *
 * Usage: pnpm column:adds:check
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  planColumnAdds,
  relationTargetsToResolve,
  type ProposedColumn,
} from "../lib/domain/data/column-adds";
import { schemaFingerprint } from "../lib/domain/data/schema-fingerprint";
import {
  COLUMN_DESCRIPTION_MAX,
  OPTION_ADD_MAX,
  planDescribes,
  planMoves,
  planOptionAdds,
  withPendingAdds,
} from "../lib/domain/data/column-edits";
import type { DataColumn, DataColumnConfig } from "../lib/domain/data/types";

let failures = 0;
function check(ok: boolean, message: string): void {
  if (ok) return;
  failures += 1;
  console.error(`✗ ${message}`);
}
function src(rel: string): string {
  return readFileSync(resolve(process.cwd(), rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

const col = (c: Partial<ProposedColumn> & Pick<ProposedColumn, "name" | "type">): ProposedColumn => ({
  description: "What goes in this column for the gate fixture.",
  ...c,
});

const LIVE = [
  { name: "Company", type: "text" },
  { name: "Stage", type: "select" },
  { name: "Contacts", type: "relation" },
];
const known = new Set(["People", "Companies"]);
const lookup = (target: string): string | null =>
  known.has(target) ? null : `Relation target "${target}" is not a database.`;
const plan = (proposed: ProposedColumn[]) =>
  planColumnAdds({ tableTitle: "Jobs", liveColumns: LIVE, proposed, relationTargetProblem: lookup });

// ── A. planner ─────────────────────────────────────────────────────────────

// A1. Present columns are dropped (case-insensitive), a type mismatch is spelled out.
{
  const p = plan([
    col({ name: "company", type: "text" }),
    col({ name: "Stage", type: "text" }),
    col({ name: "Salary", type: "number" }),
  ]);
  check(!p.refusal, `A1: a plan with present columns must not refuse (got: ${p.refusal})`);
  check(p.additions.length === 1 && p.additions[0].name === "Salary", "A1: only the missing column is added");
  check(p.alreadyPresent[0] === "company", "A1: a present column with the same type is reported by name");
  check(
    p.alreadyPresent[1] === "Stage (exists as select, you asked for text)",
    `A1: a present column with another type says so (got: ${p.alreadyPresent[1]})`,
  );
}

// A2. Everything present → no refusal, nothing to add (the tool phrases that answer).
{
  const p = plan([col({ name: "Company", type: "text" })]);
  check(!p.refusal && p.additions.length === 0, "A2: an all-present plan is an empty plan, not a refusal");
}

// A3. Duplicates in the proposal refuse, and the duplicate check runs before shape.
{
  const p = plan([
    col({ name: "Notes", type: "longText" }),
    col({ name: "notes", type: "select" }),
  ]);
  check(p.refusalKind === "duplicate", `A3: a repeated name refuses as duplicate (got: ${p.refusalKind})`);
  check(p.refusalColumn?.name === "notes", "A3: the refusal names the second occurrence");
  check(p.additions.length === 0, "A3: a refused plan carries no additions");
}

// A4. Shape: a select needs options; options on a non-select are refused.
{
  const p = plan([col({ name: "Priority", type: "select" })]);
  check(p.refusalKind === "shape" && /NO initial options/.test(p.refusal ?? ""), "A4: an option-less select refuses");
  const q = plan([col({ name: "Score", type: "number", options: [{ label: "x" }] })]);
  check(q.refusalKind === "shape", "A4: options on a number column refuse");
}

// A5. `$new:` refs refuse with their own kind and the column, so a surface can name its own tool.
{
  const p = plan([
    col({ name: "Contacts", type: "relation", target: "$new:People" }),
    col({ name: "Owner", type: "relation", target: "$new:Teams" }),
  ]);
  check(p.refusalKind === "new-table-ref", `A5: a $new: target refuses as new-table-ref (got: ${p.refusalKind})`);
  check(
    p.refusalColumn?.name === "Owner",
    `A5: the refusal is about the first NON-present offender, not an earlier present column (got: ${p.refusalColumn?.name})`,
  );
  check(!/propose_linked_databases/.test(p.refusal ?? ""), "A5: the planner's text names no chat-only tool");
}

// A6. Relation targets are judged through the caller's lookup only.
{
  const ok = plan([col({ name: "Employer", type: "relation", target: " Companies " })]);
  check(!ok.refusal && ok.additions.length === 1, `A6: a resolvable target (trimmed) is accepted (got: ${ok.refusal})`);
  const bad = plan([col({ name: "Employer", type: "relation", target: "Nowhere" })]);
  check(bad.refusalKind === "relation-target", "A6: an unresolvable target refuses as relation-target");
  check(bad.refusal === 'Relation target "Nowhere" is not a database.', "A6: the caller's wording is passed through unchanged");
}

// A7. Lookups/rollups read through a relation on the table OR in the same proposal.
{
  const onTable = plan([col({ name: "Contact email", type: "lookup", through: "contacts", column: "Email" })]);
  check(!onTable.refusal, `A7: through an existing relation is accepted (got: ${onTable.refusal})`);
  const inProposal = plan([
    col({ name: "Employer", type: "relation", target: "Companies" }),
    col({ name: "Employer size", type: "rollup", through: "Employer" }),
  ]);
  check(!inProposal.refusal && inProposal.additions.length === 2, "A7: through a relation in the same proposal is accepted");
  const missing = plan([col({ name: "Count", type: "rollup", through: "Company" })]);
  check(missing.refusalKind === "through", "A7: through a non-relation column refuses");
}

// A8. The first problem in proposal order wins; nothing partial is returned.
{
  const p = plan([
    col({ name: "Fine", type: "text" }),
    col({ name: "Broken", type: "select" }),
    col({ name: "Employer", type: "relation", target: "Nowhere" }),
  ]);
  check(p.refusalColumn?.name === "Broken", "A8: the earliest problem is the one reported");
  check(p.additions.length === 0 && p.alreadyPresent.length === 0, "A8: a refused plan returns no partial additions");
}

// A9. Serialisation: status options default to the todo group; blank names are skipped.
{
  const p = plan([
    col({ name: "   ", type: "text" }),
    col({ name: "Progress", type: "status", options: [{ label: "Open" }, { label: "Done", group: "done" }] }),
  ]);
  const options = (p.additions[0] as { options?: Array<{ group?: string }> }).options ?? [];
  check(p.additions.length === 1, "A9: a blank name is skipped, not refused");
  check(options[0]?.group === "todo" && options[1]?.group === "done", "A9: status options keep their group, defaulting to todo");
}

// A10. relationTargetsToResolve asks only for real, de-duplicated targets.
{
  const targets = relationTargetsToResolve([
    col({ name: "A", type: "relation", target: " Companies " }),
    col({ name: "B", type: "relation", target: "Companies" }),
    col({ name: "C", type: "relation", target: "$new:Teams" }),
    col({ name: "D", type: "relation" }),
    col({ name: "E", type: "text" }),
  ]);
  check(
    targets.length === 1 && targets[0] === "Companies",
    `A10: one trimmed target, no $new: refs, no missing targets (got: ${JSON.stringify(targets)})`,
  );
}

// ── B. wiring ──────────────────────────────────────────────────────────────

{
  const dataTools = src("lib/domain/ai/tools/data-tools.ts");
  const MARKER = "propose_database_columns: tool({";
  const start = dataTools.indexOf(MARKER);
  // The next tool's registration — searched from PAST this marker, which
  // itself contains ": tool({".
  const end = start >= 0 ? dataTools.indexOf(": tool({", start + MARKER.length) : -1;
  const body = start >= 0 ? dataTools.slice(start, end === -1 ? undefined : end) : "";
  check(start >= 0, "B: propose_database_columns is registered in data-tools.ts");
  check(/\bplanColumnAdds\(/.test(body), "B: propose_database_columns plans through planColumnAdds");
  check(/\brelationTargetsToResolve\(/.test(body), "B: propose_database_columns resolves targets through relationTargetsToResolve");
  check(
    !/alreadyPresent\.push\(/.test(body) && !/liveLower/.test(body),
    "B: propose_database_columns keeps no inline copy of the diff — the planner is the only judge",
  );
  check(
    !/function checkProposedColumn\b/.test(dataTools) && !/function serialiseProposedColumn\b/.test(dataTools),
    "B: the shape helpers are not re-declared in data-tools.ts",
  );
}

// ── C. schema fingerprint ─────────────────────────────────────────────────

{
  const base: DataColumn[] = [
    { id: "c1", key: "k1", name: "Company", type: "text", position: "a0", isPrimary: true, config: {}, description: "Who is hiring." },
    {
      id: "c2", key: "k2", name: "Stage", type: "select", position: "a1", isPrimary: false, description: null,
      config: { options: [{ id: "o1", label: "Applied", color: "green" }, { id: "o2", label: "Interview", color: "blue" }] },
    },
    { id: "c3", key: "k3", name: "Contacts", type: "relation", position: "a2", isPrimary: false, config: { relationTableId: "t9" }, description: null },
  ];
  const fp = (cols: DataColumn[]) => schemaFingerprint(cols);
  const edit = (id: string, patch: (c: DataColumn) => DataColumn): DataColumn[] =>
    base.map((c) => (c.id === id ? patch(structuredClone(c)) : structuredClone(c)));
  const withOptions = (opts: NonNullable<DataColumnConfig["options"]>) =>
    edit("c2", (c) => ({ ...c, config: { ...c.config, options: opts } }));
  const original = fp(base);

  check(/^sch_[0-9a-f]{16}$/.test(original), `C1: fingerprint has the sch_ + 16 hex form (got: ${original})`);
  check(fp(structuredClone(base)) === original, "C1: the same schema gives the same fingerprint");

  // OUT — none of these may refuse an apply.
  const unchanged: Array<[string, DataColumn[]]> = [
    ["C2 column order", [base[2], base[0], base[1]]],
    ["C3 a column's position (a move)", edit("c1", (c) => ({ ...c, position: "z9" }))],
    ["C4 a description edit", edit("c1", (c) => ({ ...c, description: "Rewritten." }))],
    ["C4 a description cleared", edit("c1", (c) => ({ ...c, description: null }))],
    ["C5 an option recolour", withOptions([{ id: "o1", label: "Applied", color: "red" }, { id: "o2", label: "Interview", color: "blue" }])],
    ["C5 option order", withOptions([{ id: "o2", label: "Interview", color: "blue" }, { id: "o1", label: "Applied", color: "green" }])],
    ["C5 an option's status group", withOptions([{ id: "o1", label: "Applied", color: "green", group: "done" }, { id: "o2", label: "Interview", color: "blue" }])],
    ["C6 a soft-deleted column that stays deleted", [...base, { ...base[0], id: "c4", name: "Old", deletedAt: "2026-11-01T00:00:00Z" }]],
  ];
  for (const [label, cols] of unchanged) {
    check(fp(cols) === original, `${label} must NOT change the fingerprint`);
  }

  // IN — each of these must refuse an apply planned against the original.
  const changed: Array<[string, DataColumn[]]> = [
    ["C7 a column rename", edit("c2", (c) => ({ ...c, name: "Pipeline" }))],
    ["C7 a case-only rename", edit("c2", (c) => ({ ...c, name: "stage" }))],
    ["C8 a type change", edit("c1", (c) => ({ ...c, type: "longText" }))],
    ["C9 an option label rename", withOptions([{ id: "o1", label: "Submitted", color: "green" }, { id: "o2", label: "Interview", color: "blue" }])],
    ["C9 an option added", withOptions([...(base[1].config.options ?? []), { id: "o3", label: "Offer" }])],
    ["C9 an option removed", withOptions([{ id: "o1", label: "Applied", color: "green" }])],
    ["C10 the primary column moving", edit("c1", (c) => ({ ...c, isPrimary: false }))],
    ["C10 a column becoming a locked system column", edit("c2", (c) => ({ ...c, config: { ...c.config, system: true } }))],
    ["C10 a relation pointing at another table", edit("c3", (c) => ({ ...c, config: { relationTableId: "t8" } }))],
    ["C11 a column added", [...base, { id: "c5", key: "k5", name: "Salary", type: "number", position: "a3", isPrimary: false, config: {}, description: null }]],
    ["C11 a column soft-deleted", edit("c3", (c) => ({ ...c, deletedAt: "2026-11-24T00:00:00Z" }))],
  ];
  for (const [label, cols] of changed) {
    check(fp(cols) !== original, `${label} MUST change the fingerprint`);
  }

  // A restore puts the fingerprint back: delete then restore is a no-op.
  const restored = edit("c3", (c) => ({ ...c, deletedAt: null }));
  check(fp(restored) === original, "C11: restoring a soft-deleted column returns the original fingerprint");
}

// ── D. the edit planners (describe · options · move) ─────────────────────

{
  const cols: DataColumn[] = [
    { id: "c1", key: "k1", name: "Company", type: "text", position: "a0", isPrimary: true, config: {}, description: "Who is hiring." },
    { id: "c2", key: "k2", name: "Stage", type: "select", position: "a1", isPrimary: false, description: null, config: { options: [{ id: "o1", label: "Applied" }] } },
    { id: "c3", key: "k3", name: "Salary", type: "number", position: "a2", isPrimary: false, description: null, config: {} },
    { id: "c4", key: "k4", name: "Quest", type: "status", position: "a3", isPrimary: false, description: null, config: { system: true, options: [] } },
  ];

  // D1. describe: overwrite, clear, unchanged, unknown, add-in-same-call, length, repeat.
  const d = planDescribes(
    cols,
    [
      { column: "company", description: "The employer." },
      { column: "c1", description: "again" },
      { column: "Stage", description: "" },
      { column: "Salary", description: "" },
      { column: "Nope", description: "x" },
      { column: "Remote", description: "y" },
      { column: "Quest", description: "x".repeat(COLUMN_DESCRIPTION_MAX + 1) },
    ],
    new Set(["remote"]),
  );
  check(d[0].status === "will_apply" && d[0].columnId === "c1" && d[0].description === "The employer.", "D1: a new description will apply, by case-insensitive name");
  check(d[1].status === "refused" && /twice/.test(d[1].detail), "D1: the same column described twice (by id) is refused");
  check(d[2].status === "unchanged", `D1: clearing an already-empty description is unchanged (got ${d[2].status})`);
  check(d[3].status === "unchanged", "D1: an empty description on an undescribed column is unchanged");
  check(d[4].status === "refused" && /No column named "Nope"/.test(d[4].detail), "D1: an unknown column is refused with the column list");
  check(d[5].status === "refused" && /give its description in add/.test(d[5].detail), "D1: a column added in the same call points at add");
  check(d[6].status === "refused" && new RegExp(`at most ${COLUMN_DESCRIPTION_MAX}`).test(d[6].detail), "D1: an over-long description is refused (system columns may still be described)");
  const cleared = planDescribes([{ ...cols[0] }], [{ column: "Company", description: "   " }], new Set());
  check(cleared[0].status === "will_apply" && cleared[0].description === null, "D1: a blank description clears an existing one");

  // D2. options: system locked, select-family only, dedupe, report existing, colours, status group.
  const sys = planOptionAdds({ column: cols[3], live: cols, options: [{ label: "x" }] });
  check(sys.refusalKind === "system", "D2: options on a SYSTEM column are refused");
  const notSelect = planOptionAdds({ column: cols[2], live: cols, options: [{ label: "x" }] });
  check(notSelect.refusalKind === "type" && /here: Stage, Quest/.test(notSelect.refusal ?? ""), "D2: options on a number column are refused, naming the select-like columns");
  check(planOptionAdds({ column: cols[1], live: cols, options: [] }).refusalKind === "empty", "D2: no options is refused");
  check(
    planOptionAdds({ column: cols[1], live: cols, options: Array.from({ length: OPTION_ADD_MAX + 1 }, (_, i) => ({ label: `o${i}` })) }).refusalKind === "too-many",
    "D2: more than the cap is refused"
  );
  const opt = planOptionAdds({
    column: cols[1],
    live: cols,
    options: [{ label: " applied " }, { label: "Interview", color: "blue" }, { label: "interview" }, { label: "Offer", color: "Not A Slug!" }, { label: "  " }],
  });
  check(!opt.refusal && opt.skippedExisting[0] === "applied", "D2: an existing label is reported, not re-added");
  check(opt.cleaned.length === 2 && opt.cleaned[0].label === "Interview" && opt.cleaned[0].color === "blue", "D2: duplicates collapse; slug colours survive");
  check(opt.cleaned[1].label === "Offer" && opt.cleaned[1].color === undefined, "D2: a non-slug colour is dropped, the option kept");
  const status = planOptionAdds({ column: { ...cols[3], config: { options: [] } }, live: cols, options: [{ label: "Open" }, { label: "Shut", group: "done" }] });
  check(status.cleaned[0].group === "todo" && status.cleaned[1].group === "done", "D2: status options default to the todo group");
  const replaced = planOptionAdds({ column: cols[1], live: cols, options: [{ label: "Applied" }], replace: true });
  check(replaced.cleaned.length === 1 && replaced.skippedExisting.length === 0, "D2: replace mode keeps existing labels in the new set");

  // D3. moves: relative, sequential, unchanged, XOR, self, pending adds, one key each.
  const ordered = cols.map((c) => ({ id: c.id, name: c.name, position: c.position }));
  const m = planMoves(ordered, [
    { column: "Salary", after: "Company" },
    { column: "Stage", before: "Company" },
    { column: "Salary", after: "Company" },
    { column: "Quest", after: "Stage", before: "Company" },
    { column: "Quest" },
    { column: "Company", after: "company" },
    { column: "Ghost", after: "Company" },
  ]);
  check(m[0].status === "will_apply" && !!m[0].position && m[0].position > "a0" && m[0].position < "a1", "D3: after Company lands strictly between Company and Stage");
  check(m[1].status === "will_apply" && !!m[1].position && m[1].position < "a0", "D3: before the first column lands before it");
  check(m[2].status === "unchanged", `D3: a move that is already true is unchanged (got ${m[2].status})`);
  check(m[3].status === "refused" && m[4].status === "refused", "D3: both or neither of after/before is refused");
  check(m[5].status === "refused" && /itself/.test(m[5].detail), "D3: a column placed relative to itself is refused");
  check(m[6].status === "refused", "D3: an unknown column is refused");
  const pending = withPendingAdds(ordered, ["Remote"]);
  const mp = planMoves(pending, [{ column: "Remote", after: "Company" }]);
  check(pending[pending.length - 1].position > "a3" && mp[0].status === "will_apply", "D3: a column added in the same call can be placed");
}

// D4. A column the USER protected refuses every edit (describe, options, move) — never silently.
{
  const guarded: DataColumn = { id: "g1", key: "kg", name: "Guarded", type: "select", position: "a5", isPrimary: false, description: null, config: { protected: true, options: [{ id: "o1", label: "A" }] } };
  const free: DataColumn = { id: "f1", key: "kf", name: "Free", type: "text", position: "a6", isPrimary: false, description: null, config: {} };
  const d = planDescribes([guarded, free], [{ column: "Guarded", description: "New words." }], new Set());
  check(d[0].status === "refused" && /PROTECTED by the user/.test(d[0].detail), "D4: describing a protected column is refused, naming the protection");
  const o = planOptionAdds({ column: guarded, live: [guarded, free], options: [{ label: "B" }] });
  check(o.refusalKind === "protected", "D4: adding options to a protected column is refused");
  const ordered = [guarded, free].map((c) => ({ id: c.id, name: c.name, position: c.position, protected: c.config.protected === true }));
  const m = planMoves(ordered, [{ column: "Guarded", after: "Free" }, { column: "Free", before: "Guarded" }]);
  check(m[0].status === "refused" && /PROTECTED/.test(m[0].detail), "D4: moving a protected column is refused");
  check(m[1].status === "will_apply", "D4: a protected column may still ANCHOR another column's move");
}

// ── E. MCP wiring and the user-initiated rule ─────────────────────────────

{
  const server = src("lib/domain/mcp/server.ts");
  const rule = /USER_INITIATED_SCHEMA_RULE =\s*"([^"]+)"/.exec(server)?.[1] ?? "";
  for (const phrase of [
    "ONLY when the user asked for this schema change",
    "redundant, misnamed, empty or out of order is not a reason to call it",
    "Move a column only when the user asked for that placement",
    "never reorder to tidy up",
    "Never re-propose a change the user rejected",
  ]) {
    check(rule.includes(phrase), `E: the user-initiated rule says "${phrase}"`);
  }
  const block = server.slice(server.indexOf('"garden_change_columns",'), server.indexOf("server.register", server.indexOf('"garden_change_columns",')));
  check(/\$\{USER_INITIATED_SCHEMA_RULE\}/.test(block), "E: garden_change_columns' description carries the user-initiated rule");
  check(/type can never change/.test(block), "E: the description states that types never change, with the add-copy-delete path");
  check(/each with a REQUIRED description/.test(block), "E: the description says an added column's description is REQUIRED");

  const dataTools = src("lib/domain/ai/tools/data-tools.ts");
  const opts = dataTools.slice(dataTools.indexOf("propose_column_options: tool({"), dataTools.indexOf("propose_database_columns: tool({"));
  check(/planOptionAdds\(/.test(opts) && !/existingLower\.has\(/.test(opts), "E: chat's propose_column_options cleans options through planOptionAdds, with no inline copy");
}

if (failures > 0) {
  console.error(`\ncolumn:adds:check — ${failures} failure${failures === 1 ? "" : "s"}`);
  process.exit(1);
}
console.log("✓ column:adds:check — planner (A1–A10), wiring (B), schema fingerprint (C1–C11), edit planners (D1–D3) and MCP rule (E) hold");
