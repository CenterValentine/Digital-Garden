/**
 * Scribe receipts — client-safe parsers for the sentinels Scribe's tools
 * attach (SCRIBE-PLAN §5). No Prisma, no server imports.
 *
 * - `__rowWrites`   — a direct or approved landing (insert_rows / update_row)
 * - `__reorganize`  — an approved move_content
 * - `__scopedChat`  — an open_scoped_chat delegation
 */

import type { UndoMove } from "@/lib/domain/organizing/organize-pure";

export interface RowWritesReceipt {
  tableId: string;
  tableTitle: string;
  rowIds: string[];
  operation: "inserted" | "updated";
  directness: string;
  link: string;
}

export interface ReorganizeReceipt {
  moves: Array<{
    contentId: string;
    title: string;
  }>;
  destination?: { id: string; title: string } | null;
  /** The shared organizing service's inverse moves, replayed in order by the undo route. */
  undo: UndoMove[];
}

export interface ScopedChatReceipt {
  conversationId: string;
  contentNodeId: string | null;
  title: string | null;
  targetId: string;
  targetTitle: string;
}

export type ScribeAction =
  | { kind: "rows"; receipt: RowWritesReceipt }
  | { kind: "reorganize"; receipt: ReorganizeReceipt }
  | { kind: "scopedChat"; receipt: ScopedChatReceipt };

function parseObject(output: unknown, key: string): Record<string, unknown> | null {
  if (typeof output === "string") {
    if (!output.includes(`"${key}"`)) return null;
    try {
      const parsed = JSON.parse(output) as unknown;
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  if (output && typeof output === "object" && key in (output as Record<string, unknown>)) {
    return output as Record<string, unknown>;
  }
  return null;
}

/** Sniff a tool output for one of Scribe's action sentinels. */
export function parseScribeAction(output: unknown): ScribeAction | null {
  const rows = parseObject(output, "__rowWrites");
  if (rows) {
    const r = rows.__rowWrites as Partial<RowWritesReceipt> | undefined;
    if (r && typeof r.tableId === "string" && Array.isArray(r.rowIds)) {
      return {
        kind: "rows",
        receipt: {
          tableId: r.tableId,
          tableTitle: typeof r.tableTitle === "string" ? r.tableTitle : "database",
          rowIds: r.rowIds.filter((x): x is string => typeof x === "string"),
          operation: r.operation === "updated" ? "updated" : "inserted",
          directness: typeof r.directness === "string" ? r.directness : "",
          link: typeof r.link === "string" ? r.link : "",
        },
      };
    }
  }
  const reorg = parseObject(output, "__reorganize");
  if (reorg) {
    const r = reorg.__reorganize as Partial<ReorganizeReceipt> | undefined;
    if (r && Array.isArray(r.moves)) {
      return { kind: "reorganize", receipt: { moves: r.moves, destination: r.destination, undo: Array.isArray(r.undo) ? r.undo : [] } };
    }
  }
  const chat = parseObject(output, "__scopedChat");
  if (chat) {
    const r = chat.__scopedChat as Partial<ScopedChatReceipt> | undefined;
    if (r && typeof r.conversationId === "string" && typeof r.targetId === "string") {
      return {
        kind: "scopedChat",
        receipt: {
          conversationId: r.conversationId,
          contentNodeId: typeof r.contentNodeId === "string" ? r.contentNodeId : null,
          title: typeof r.title === "string" ? r.title : null,
          targetId: r.targetId,
          targetTitle: typeof r.targetTitle === "string" ? r.targetTitle : "",
        },
      };
    }
  }
  return null;
}
