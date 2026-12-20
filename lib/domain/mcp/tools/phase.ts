import "server-only";

/**
 * `garden_record_phase` — report each phase of a charter run as it is reached
 * (MCP-APPS-PLAN §5.2, Way A). A sibling of `garden_record_sitting`, which stays
 * the closing call and the only place totals are added. This one stamps a
 * short-lived run record, so a chat that dies at phase 3 leaves a resumable
 * trace and the next agent's charter read says where to continue.
 *
 * It stores no content and adds nothing to any ledger; the shared write grant
 * for ledger rows is still the gate, so a read-only token can't scribble
 * progress either.
 */

import type { z } from "zod";
import type { JSONContent } from "@tiptap/core";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { listCharters } from "@/lib/domain/ai/charters/registry";
import { parseCharter } from "@/lib/domain/ai/charters/parse";
import type { McpPrincipal } from "../auth";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import type { recordPhaseInput } from "../schemas";
import { readRun, saveRun } from "../runs";
import { describeReport, nextRun, runIsLive, validatePhase } from "../runs-pure";

type RecordPhaseArgs = z.infer<typeof recordPhaseInput>;

export async function recordPhase(scope: McpScope, principal: McpPrincipal, args: RecordPhaseArgs): Promise<McpToolResult> {
  try {
    const quest = args.quest.trim();
    if (!quest) return refuse("Name the quest: the ongoing matter this run is working on (the same label garden_record_sitting will use).");

    const wanted = args.charter.trim().toLowerCase();
    const all = await listCharters(scope.userId);
    const charter = all.find((c) => c.id === args.charter.trim()) ?? all.find((c) => c.title.trim().toLowerCase() === wanted);
    if (!charter || !(await scope.nodeInScope(charter.id))) {
      return refuse(`No charter "${args.charter}" within this token's reach. garden_search with types ["charter"] lists the ones it reaches.`);
    }

    const payload = await prisma.notePayload.findUnique({ where: { contentId: charter.id }, select: { tiptapJson: true } });
    const phaseTotal = payload?.tiptapJson ? parseCharter(payload.tiptapJson as unknown as JSONContent).phases.length : 0;
    const problem = validatePhase(args.phase, phaseTotal);
    if (problem) return refuse(problem, { phases: phaseTotal });

    const now = new Date();
    const previous = await readRun(scope.userId, charter.id);
    const run = nextRun(previous, { charterId: charter.id, charterTitle: charter.title, quest, phase: args.phase, phaseTotal, status: args.status, note: args.note, client: principal.token.name }, now);
    const continued = !!previous && runIsLive(previous, now) && previous.quest === run.quest;

    if (!(await saveRun(scope.userId, run))) {
      return ok("Run tracking is not available on this server right now, so nothing was recorded. Carry on with the charter and close it with garden_record_sitting as usual.", {
        recorded: false,
        reason: "unavailable",
      });
    }
    return ok(describeReport(run), {
      recorded: true,
      charter: { id: charter.id, title: charter.title },
      quest: run.quest,
      phase: run.phase,
      phaseTotal: run.phaseTotal,
      status: run.status,
      continued,
      expiresAt: run.expiresAt,
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:record_phase_caught", summary: "garden_record_phase failed", error });
    return internalError("garden_record_phase", error, Object.keys(args));
  }
}
