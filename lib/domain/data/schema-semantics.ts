/**
 * What a database's stored AI summary DEPENDS ON — the schema facts whose
 * change should make that summary stale.
 *
 * Why this exists: the context engine double-checks a dirty bit before it
 * spends (`computeSourceHash`, lib/domain/ai-context/metadata.ts). For a
 * database that hash covered only id / title / bodyHash / updatedAt, none of
 * which a column edit touches — so every schema change was marked dirty and
 * then cleared as "over-marked" without regenerating. A summary written
 * before a column was added, renamed or given a default stayed forever.
 *
 * Why the INPUTS and not the digest text: the summary is generated from the
 * schema digest (digest.ts), but hashing its wording would re-stale every
 * database summary — on the user's own key — whenever the digest's phrasing
 * changes in code. Chat and MCP read the live digest per request anyway;
 * the stored summary only has to follow the SCHEMA.
 *
 * Rule for config: everything is IN except an explicit display-only list.
 * A new config field (as `defaultValue` was) then counts by default instead
 * of being silently missed. Column order and option colour/order are OUT:
 * a drag or a recolour must not cost a regeneration.
 *
 * Pure — no Prisma; `pnpm data:summary-hash:check` pins it.
 */

import type { DataColumnConfig, SelectOption } from "./types";

/**
 * Config keys that change how cells LOOK, never what the table means.
 * Adding a key here is a decision that editing it should cost nothing.
 */
export const DISPLAY_ONLY_CONFIG_KEYS: ReadonlySet<string> = new Set([
  "checkDisplay",
  "checkColor",
  "useGrouping",
  "precision",
]);

/**
 * Row count to an order of magnitude — shared with the digest, which shows
 * the same bucket. An exact count would re-stale on every row add.
 */
export function bucketRowCount(n: number): string {
  if (n === 0) return "empty";
  if (n <= 10) return "about 10 rows";
  if (n <= 100) return "tens of rows";
  if (n <= 1000) return "hundreds of rows";
  return "thousands of rows";
}

export interface SchemaSemanticsColumn {
  id: string;
  name: string;
  type: string;
  description: string | null;
  isPrimary: boolean;
  config: unknown;
  deletedAt?: Date | string | null;
}

export interface SchemaSemanticsInput {
  mode: string;
  description: string | null;
  rowCount: number;
  columns: SchemaSemanticsColumn[];
}

function semanticOptions(options: SelectOption[]): unknown[] {
  // Sorted by id: reordering options in the grid is display. The group is
  // kept — Done vs Canceled is meaning, not colour.
  return [...options]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((o) => ({ id: o.id, label: o.label, group: o.group ?? null }));
}

function semanticConfig(raw: unknown): Record<string, unknown> {
  const config = (raw ?? {}) as DataColumnConfig & Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(config)) {
    if (DISPLAY_ONLY_CONFIG_KEYS.has(key)) continue;
    const value = config[key];
    if (value === undefined) continue;
    out[key] = key === "options" && Array.isArray(value) ? semanticOptions(value) : value;
  }
  return out;
}

/**
 * The value to hash. Live columns only, sorted by id (position is OUT);
 * key order is irrelevant downstream (stableHash canonicalises).
 */
export function schemaSemantics(input: SchemaSemanticsInput): unknown {
  return {
    mode: input.mode,
    description: input.description ?? null,
    size: bucketRowCount(input.rowCount),
    columns: input.columns
      .filter((c) => !c.deletedAt)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        description: c.description ?? null,
        primary: c.isPrimary === true,
        config: semanticConfig(c.config),
      })),
  };
}
