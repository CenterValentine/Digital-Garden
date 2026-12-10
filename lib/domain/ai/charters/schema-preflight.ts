/**
 * The schema preflight every charter run carries (owner rule, 2026-10-09).
 *
 * A charter names databases, columns (`[[Jobs#Status]]`) and the relations
 * between them; a run that finds one missing used to improvise — the
 * "Apply for a job" runs grew a `Quest · <job>` column per job on a table
 * whose link already existed. The reference manifest marks what is missing
 * (route `resolveCharterReferenceContext`, lib/domain/data/server/column-links.ts);
 * this line tells the model what to do about it, on every charter path.
 */
export const CHARTER_SCHEMA_PREFLIGHT =
  "**Before acting on this charter:** make sure the databases, columns and relations it names exist — the linked-extensions list above marks any that are missing. If one is missing, STOP and offer to create or link it before relying on it. Never invent a substitute or bookkeeping column, and never link tables through a new column when a relation between them already exists. If the user says something exists, believe them and find it (it may be named differently).";

/**
 * The same preflight for an MCP client (MCP-CHARTERS-AND-SCHEMA-PLAN §A3).
 * Over MCP no user may be present — a scheduled routine runs the charter —
 * so "STOP and offer" would stall it. With a user: say what is missing and
 * add it with garden_change_columns only if they ask. Without one: record it
 * and end the sitting. Pinned as source text by mcp:surface:check.
 */
export const CHARTER_SCHEMA_PREFLIGHT_MCP =
  "**Before acting on this charter:** check the manifest above for databases or columns marked MISSING. If the user is present, tell them what is missing and, only if they ask, add it with garden_change_columns. If no user is present (a scheduled or unattended run), record what is missing in the run's log and end the sitting. Never invent a substitute or bookkeeping column, and never link tables through a new column when a relation between them already exists. If the user says something exists, believe them and find it (it may be named differently).";
