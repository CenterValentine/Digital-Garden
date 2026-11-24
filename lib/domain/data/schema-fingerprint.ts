/**
 * Schema fingerprint (MCP-CHARTERS-AND-SCHEMA-PLAN §B5.2).
 *
 * `garden_change_columns` applies only against the schema the caller
 * planned against: `plan` (and `garden_read` on a database) return this
 * fingerprint, `apply` must send it back as `expectSchema`, and a mismatch
 * refuses with the new one. It is the schema's counterpart to the row
 * tools' required `expect`.
 *
 * What goes INTO the fingerprint decides what counts as "the schema moved
 * under you". Too little, and an apply lands on a table the user just
 * reshaped in the grid. Too much, and a cosmetic edit (someone recolours an
 * option) refuses a plan that was still perfectly valid — the caller must
 * re-plan, and an unattended run may give up.
 *
 * Order-independent by construction: columns are sorted by id before
 * hashing, so a drag in the grid never changes it.
 */

import { createHash } from "node:crypto";
import type { DataColumn } from "./types";

/**
 * The fields of ONE live column that a pending plan depends on (owner
 * decision 2026-11-24: "no bugs or hiccups from normal or special use
 * cases"). The rule: whatever a plan could have decided differently had it
 * seen the edit is IN; whatever it could not is OUT.
 *
 * IN
 *  - id: the column exists (soft-deleted columns are filtered out by the
 *    caller, so a delete changes the fingerprint and a restore puts it back).
 *  - name, EXACT: adds are judged against live names, renames and removes
 *    name their column. Exact rather than case-folded on purpose: the cost
 *    of a case-only rename refusing an apply is one re-plan; the cost of
 *    missing a rename is a duplicate or a misdirected change.
 *  - type: "exists as select, you asked for text" is a plan decision.
 *  - isPrimary: the primary column cannot be removed.
 *  - config.system: a locked charter-ledger column refuses shape changes.
 *  - config.relationTableId: what a relation points at — a lookup or rollup
 *    planned through it reads THAT table.
 *  - options as [id, label]: option renames find their option by label and
 *    cells store the id.
 *
 * OUT
 *  - description: overwritable by design; `describe[]` overwrites.
 *  - position: moves are relative ("after Company"), never an index.
 *  - option color, group and ORDER: display only — options are sorted by
 *    id below, so reordering them in the grid changes nothing.
 *  - key: immutable.
 *  - number/date/checkbox display settings: no plan reads them.
 */
export function fingerprintFields(column: DataColumn): unknown[] {
  const config = column.config ?? {};
  const options = (config.options ?? [])
    .map((o) => [o.id, o.label] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return [
    column.id,
    column.name,
    column.type,
    column.isPrimary === true,
    config.system === true,
    config.relationTableId ?? null,
    options,
  ];
}

/** The fingerprint of a table's LIVE columns, e.g. `sch_3f9a…` (16 hex). */
export function schemaFingerprint(columns: ReadonlyArray<DataColumn>): string {
  const parts = columns
    .filter((c) => !c.deletedAt)
    .slice()
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(fingerprintFields);
  const hash = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return `sch_${hash.slice(0, 16)}`;
}
