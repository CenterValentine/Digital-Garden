/**
 * What the AI learns from a `[[Database#Column]]` link: the column's header
 * and its description (lib/domain/data/column-anchor.ts).
 *
 * ONE describer for every AI read of a note — read_content, the chunked
 * reads of the open note, @-mentions, and a charter's reference manifest —
 * so a column link means the same thing to the model wherever it meets one.
 * Each caller collects the column links in what it is about to show (after
 * the private-content strip, so a commented-out link adds nothing) and
 * appends this block.
 *
 * Owner-scoped like read_content: a link to someone else's table describes
 * nothing.
 */

import { prisma } from "@/lib/database/client";
import { onlyUuids } from "@/lib/domain/content/uuid";

/** A column named by a hand-typed `[[Jobs#Status]]` — no id, only a name. */
export interface ColumnNameRef {
  databaseId: string;
  name: string;
  /** For the "no such column" line — the model needs to say WHICH table. */
  databaseTitle?: string;
}

/**
 * What the model does about a column that is named but not there. Also the
 * wording the charter preflight uses — one rule, one phrasing.
 */
export const MISSING_COLUMN_RULE =
  "Do not substitute another column or invent one: stop and offer to create it (propose_database_columns) — unless the user says it exists under another name, then use that one.";

/**
 * The same rule for an MCP client (MCP-CHARTERS-AND-SCHEMA-PLAN §A3): there
 * may be no user present, so "stop and offer" becomes "ask if someone is
 * there, otherwise record it and end" — and the tool to add it is MCP's.
 */
export const MISSING_COLUMN_RULE_MCP =
  "Do not substitute another column or invent one. If the user is present, tell them and, if they ask, add it with garden_change_columns; if no one is present, record what is missing and end the run — unless the user says it exists under another name, then use that one.";

/**
 * Who reads the block. The facts are the same; the tool names are the
 * reader's own (chat: query_database; MCP: garden_query_rows).
 */
export interface DescribeColumnsOptions {
  surface?: "chat" | "mcp";
  /**
   * Databases this reader may reach; null or absent = all of the user's.
   * Columns elsewhere are counted, never described (an MCP token's reach).
   */
  reachableDatabaseIds?: ReadonlySet<string> | null;
}

/** Enough for a link-heavy note; a model that needs more reads the schema. */
const MAX_DESCRIBED_COLUMNS = 25;

interface DescribedColumn {
  id: string;
  name: string;
  type: string;
  description: string | null;
  databaseId: string;
  databaseTitle: string;
}

async function loadColumns(
  userId: string,
  columnIds: readonly string[],
  byName: readonly ColumnNameRef[],
): Promise<DescribedColumn[]> {
  const ids = onlyUuids(columnIds).slice(0, MAX_DESCRIBED_COLUMNS);
  const named = byName
    .filter((ref) => ref.name.trim() && onlyUuids([ref.databaseId]).length === 1)
    .slice(0, MAX_DESCRIBED_COLUMNS);
  if (ids.length === 0 && named.length === 0) return [];

  const rows = await prisma.dataColumn.findMany({
    where: {
      deletedAt: null,
      table: { content: { ownerId: userId, deletedAt: null } },
      OR: [
        ...(ids.length ? [{ id: { in: ids } }] : []),
        ...named.map((ref) => ({
          tableId: ref.databaseId,
          name: { equals: ref.name.trim(), mode: "insensitive" as const },
        })),
      ],
    },
    select: {
      id: true,
      name: true,
      type: true,
      description: true,
      tableId: true,
      table: { select: { content: { select: { title: true } } } },
    },
  });

  // Link order, not table order — the model reads them as the note cites them.
  const order = new Map<string, number>();
  ids.forEach((id, index) => order.set(id.toLowerCase(), index));
  named.forEach((ref, index) =>
    order.set(`${ref.databaseId}#${ref.name.trim().toLowerCase()}`, ids.length + index),
  );
  const rank = (row: (typeof rows)[number]) =>
    order.get(row.id.toLowerCase()) ??
    order.get(`${row.tableId}#${row.name.toLowerCase()}`) ??
    Number.MAX_SAFE_INTEGER;

  return rows
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, MAX_DESCRIBED_COLUMNS)
    .map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      description: row.description?.trim() || null,
      databaseId: row.tableId,
      databaseTitle: row.table.content.title,
    }));
}

/**
 * The "Linked database columns" block for the given column links, or "" when
 * there are none (or none resolve). Never throws — a failed lookup must not
 * blank the read it decorates.
 */
export async function describeLinkedColumns(
  userId: string,
  columnIds: readonly string[],
  byName: readonly ColumnNameRef[] = [],
  options: DescribeColumnsOptions = {},
): Promise<string> {
  try {
    const mcp = options.surface === "mcp";
    const rule = mcp ? MISSING_COLUMN_RULE_MCP : MISSING_COLUMN_RULE;
    const loaded = await loadColumns(userId, columnIds, byName);
    const reach = options.reachableDatabaseIds ?? null;
    const columns = reach ? loaded.filter((column) => reach.has(column.databaseId)) : loaded;
    const outOfReach = loaded.length - columns.length;
    // A link that names a column which is not there is a FINDING, not
    // noise: the reader (often a charter run) is about to rely on it. Say
    // so, and say what to do — stop and offer, never substitute
    // (DATABASE-COLUMN-LINKS, owner rule 2026-10-09).
    // Found includes columns out of reach: they exist, they are just not ours to describe.
    const foundIds = new Set(loaded.map((column) => column.id.toLowerCase()));
    const missingIds = onlyUuids(columnIds).filter((id) => !foundIds.has(id.toLowerCase()));
    const missingNames = byName.filter(
      (ref) =>
        !loaded.some(
          (column) =>
            column.databaseId === ref.databaseId &&
            column.name.toLowerCase() === ref.name.trim().toLowerCase(),
        ),
    );
    if (columns.length === 0 && missingIds.length === 0 && missingNames.length === 0 && outOfReach === 0) return "";
    const lines = columns.map(
      (column) =>
        `- [[${column.databaseTitle}#${column.name}]] — column "${column.name}" (${column.type}) in database "${column.databaseTitle}" (${mcp ? `garden_query_rows database: ${column.databaseId}` : `query_database databaseId: ${column.databaseId}`}). ` +
        (column.description
          ? `Description: ${column.description}`
          : "No description written for this column."),
    );
    for (const ref of missingNames) {
      const table = ref.databaseTitle ? `"${ref.databaseTitle}"` : `databaseId ${ref.databaseId}`;
      lines.push(
        `- [[${ref.databaseTitle ?? "Database"}#${ref.name.trim()}]] — NO column named "${ref.name.trim()}" exists in ${table}. ${rule}`,
      );
    }
    if (missingIds.length > 0) {
      lines.push(
        `- ${missingIds.length} linked column${missingIds.length === 1 ? " no longer exists" : "s no longer exist"} (deleted, or in a database you cannot read). ${rule}`,
      );
    }
    if (outOfReach > 0) {
      lines.push(
        `- ${outOfReach} linked column${outOfReach === 1 ? " is" : "s are"} in a database outside this token's reach — not described here.`,
      );
    }
    return (
      "**Linked database columns** (a `[[Database#Column]]` link points at one column — its header and description):\n" +
      lines.join("\n")
    );
  } catch {
    return "";
  }
}
