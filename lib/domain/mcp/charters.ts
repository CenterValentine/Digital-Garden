import "server-only";

/**
 * Charters over MCP (MCP-CHARTERS-AND-SCHEMA-PLAN §A1–§A3).
 *
 * The failure designed against: a model meets a charter, treats it as an
 * ordinary note, summarises it or improvises around it, and never follows
 * it. So a charter is recognised where models actually meet it — the
 * default `garden_read`, search hits, tree entries, the `charter` prompt —
 * and every one of those marks it, in the text AND in `structuredContent`
 * (Claude Code renders only the structured channel when a result has one).
 *
 * The compiled charter is what a model needs to FOLLOW it: the banner, the
 * standing rules and every phase in order, a reference manifest phrased in
 * MCP's own tools and reach, the linked columns' headers and descriptions,
 * and the MCP preflight. The raw note — what an EDITOR needs — is the
 * opt-in (`parts: ["source"]`).
 *
 * What is deliberately NOT here (§A5): the checkpoint gate, phase-by-phase
 * disclosure, model and output directives. The client runs the turn.
 */

import type { JSONContent } from "@tiptap/core";
import { prisma } from "@/lib/database/client";
import { charterDescriptionFromMetadata, isCharterMetadata } from "@/lib/domain/ai/charters/registry";
import { extractIngestReferences, parseCharter, type CharterReference } from "@/lib/domain/ai/charters/parse";
import { renderCharterSection } from "@/lib/domain/ai/charters/render";
import { resolveCharterLinks, type CharterLinkKind } from "@/lib/domain/ai/charters/references";
import { CHARTER_SCHEMA_PREFLIGHT_MCP } from "@/lib/domain/ai/charters/schema-preflight";
import { describeLinkedColumns } from "@/lib/domain/data/server/column-links";
import { getServerExtensions } from "@/lib/domain/editor/extensions-server";
import type { McpScope } from "./jurisdiction";

/** The first line of every charter read. Pinned by mcp:surface:check. */
export function charterBanner(title: string): string {
  return `CHARTER — "${title}": the user's operating procedure for a recurring task. Follow it: standing rules always, phases in order. Do not summarise it or improvise around it.`;
}

/** Added when the caller asked for the raw note instead. */
export const CHARTER_SOURCE_NOTE =
  'You asked for its SOURCE: the raw note, for editing (its updatedAt is what garden_write_note replace compares). To FOLLOW the charter, read it without parts: the default read is the compiled procedure.';

/** The label search hits and tree entries carry. */
export const CHARTER_LABEL = "CHARTER · ";

export { isCharterMetadata };

export interface ManifestEntry {
  title: string;
  kind: CharterLinkKind;
  /** Absent when missing, and when outside the token's reach (the title is in the charter text already). */
  id?: string;
  inReach: boolean;
  ingest: boolean;
}

export interface CompiledCharter {
  text: string;
  structured: {
    banner: string;
    title: string;
    description: string;
    standingRules: string;
    phases: Array<{ title: string; text: string }>;
    manifest: ManifestEntry[];
    linkedColumns: string;
    preflight: string;
  };
}

function manifestLine(entry: ManifestEntry): string {
  const ingest = entry.ingest ? " · INGEST IN FULL: read all of it before acting" : "";
  if (entry.kind === "missing") return `- [[${entry.title}]] — MISSING: no note, folder or database has this title`;
  if (!entry.inReach) return `- [[${entry.title}]] — ${entry.kind.toUpperCase()} outside this token's reach (cannot be read here; tell the user if the procedure needs it)`;
  switch (entry.kind) {
    case "database":
      return `- [[${entry.title}]] — DATABASE: garden_query_rows database "${entry.id}" (schema: garden_read id "${entry.id}"; resource garden://database/${entry.id})${entry.ingest ? " · INGEST IN FULL: page every row, following nextCursor until it is null, before acting" : ""}`;
    case "folder":
      return `- [[${entry.title}]] — FOLDER: garden_read id "${entry.id}" when the current phase needs it${ingest}`;
    case "sub-charter":
      return `- [[${entry.title}]] — SUB-CHARTER: garden_read id "${entry.id}" returns its compiled procedure; follow it where this charter calls for it${ingest}`;
    default:
      return `- [[${entry.title}]] — note: garden_read id "${entry.id}" when the current phase needs it${ingest}`;
  }
}

/** Compile one charter for an MCP reader, or null when it is not a reachable charter. */
export async function compileCharterForMcp(scope: McpScope, charterId: string): Promise<CompiledCharter | null> {
  if (!(await scope.nodeInScope(charterId))) return null;
  const node = await prisma.contentNode.findFirst({
    where: { id: charterId, ownerId: scope.userId, deletedAt: null, contentType: { in: ["note", "folder"] } },
    select: { title: true, notePayload: { select: { tiptapJson: true, metadata: true } } },
  });
  const json = node?.notePayload?.tiptapJson as JSONContent | undefined;
  if (!node || !json || !isCharterMetadata(node.notePayload?.metadata)) return null;

  const parsed = parseCharter(json);
  const ext = getServerExtensions();
  const banner = charterBanner(node.title);
  const description = charterDescriptionFromMetadata(node.notePayload?.metadata);
  const standingRules = renderCharterSection(parsed.standingRules.content, ext);
  const phases = parsed.phases.map((phase) => ({ title: phase.title, text: renderCharterSection(phase.content, ext) }));

  // Manifest: every link in the standing rules and every phase, resolved
  // once (charters/references.ts), phrased in MCP's tools and reach.
  const references: CharterReference[] = [
    ...parsed.standingRules.references,
    ...parsed.phases.flatMap((phase) => phase.references),
  ];
  const ingestTitles = new Set(
    extractIngestReferences([...parsed.standingRules.content, ...parsed.phases.flatMap((phase) => phase.content)]).map((r) => r.targetTitle)
  );
  const links = await resolveCharterLinks(scope.userId, references);
  const manifest: ManifestEntry[] = [];
  for (const link of links) {
    const inReach = !link.id
      ? true
      : link.kind === "database"
        ? await scope.tableInScope(link.id)
        : await scope.nodeInScope(link.id);
    manifest.push({
      title: link.title,
      kind: link.kind,
      ...(link.id && inReach ? { id: link.id } : {}),
      inReach,
      ingest: ingestTitles.has(link.title),
    });
  }

  // `[[Database#Column]]` links: the ONE describer, phrased for MCP and
  // limited to the databases this token reaches.
  const byTitle = new Map(links.map((link) => [link.title, link]));
  const columnRefs = references.filter((r) => r.column && byTitle.get(r.targetTitle)?.kind === "database");
  const linkedColumns = columnRefs.length
    ? await describeLinkedColumns(
        scope.userId,
        columnRefs.flatMap((r) => (r.column?.id ? [r.column.id] : [])),
        columnRefs.flatMap((r) =>
          r.column && !r.column.id ? [{ databaseId: byTitle.get(r.targetTitle)!.id!, databaseTitle: r.targetTitle, name: r.column.name }] : []
        ),
        { surface: "mcp", reachableDatabaseIds: await scope.tableIds() }
      )
    : "";

  const parts: string[] = [banner, `# Charter: ${node.title}`];
  if (description) parts.push(`Purpose: ${description}`);
  if (standingRules.trim()) parts.push(`## Standing rules (apply in every phase)\n${standingRules}`);
  phases.forEach((phase, i) => parts.push(`## Phase ${i + 1} of ${phases.length}: ${phase.title}\n${phase.text}`));
  if (manifest.length > 0) {
    parts.push(`## What this charter links to\n${manifest.map(manifestLine).join("\n")}`);
  }
  if (linkedColumns) parts.push(linkedColumns);
  parts.push(CHARTER_SCHEMA_PREFLIGHT_MCP);

  return {
    text: parts.join("\n\n"),
    structured: {
      banner,
      title: node.title,
      description,
      standingRules,
      phases,
      manifest,
      linkedColumns,
      preflight: CHARTER_SCHEMA_PREFLIGHT_MCP,
    },
  };
}
