/**
 * Resolve a charter's `[[links]]` to what they point at — ONCE, for every
 * surface (MCP-CHARTERS-AND-SCHEMA-PLAN §A2).
 *
 * The chat route's reference manifest used to resolve AND phrase in one
 * function, in chat's tool names, so the MCP server could not reuse it. Now
 * this file resolves (a link → its kind and id) and each surface phrases:
 * the chat route in `query_database` / `read_content` / `read_folder_context`,
 * the MCP server in `garden_query_rows` / `garden_read` and its reach. The
 * same split the column describer follows: one source, phrased per reader.
 *
 * Resolution rules are the chat route's, unchanged: a link resolves by its
 * exact title among the owner's live notes, folders and databases; a note
 * or folder flagged as a charter is a SUB-CHARTER.
 */

import { prisma } from "@/lib/database/client";
import { isCharterMetadata } from "./registry";
import type { CharterReference } from "./parse";

export type CharterLinkKind = "database" | "folder" | "note" | "sub-charter" | "missing";

export interface ResolvedCharterLink {
  /** The link's title as written — the key every surface phrases by. */
  title: string;
  kind: CharterLinkKind;
  /** Absent when missing. */
  id?: string;
  /** The node's own type (a sub-charter may be a note or a folder). Absent when missing. */
  contentType?: "note" | "folder" | "data";
}

/** One entry per unique title, in first-appearance order. */
export async function resolveCharterLinks(
  userId: string,
  references: ReadonlyArray<CharterReference>,
): Promise<ResolvedCharterLink[]> {
  const titles = Array.from(new Set(references.map((reference) => reference.targetTitle)));
  if (titles.length === 0) return [];
  const nodes = await prisma.contentNode.findMany({
    where: {
      ownerId: userId,
      title: { in: titles },
      contentType: { in: ["note", "folder", "data"] },
      deletedAt: null,
    },
    select: {
      id: true,
      title: true,
      contentType: true,
      notePayload: { select: { metadata: true } },
    },
  });
  const byTitle = new Map(nodes.map((node) => [node.title, node]));
  return titles.map((title): ResolvedCharterLink => {
    const node = byTitle.get(title);
    if (!node) return { title, kind: "missing" };
    const contentType = node.contentType as "note" | "folder" | "data";
    if (contentType === "data") return { title, kind: "database", id: node.id, contentType };
    // A folder can itself be a charter (its notes panel holds the body).
    const charter = isCharterMetadata(node.notePayload?.metadata);
    return { title, kind: charter ? "sub-charter" : contentType === "folder" ? "folder" : "note", id: node.id, contentType };
  });
}
