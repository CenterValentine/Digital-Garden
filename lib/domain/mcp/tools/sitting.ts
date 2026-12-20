import "server-only";

/**
 * `garden_record_sitting` — one call at the end of a charter run
 * (MCP-CHARTERS-AND-SCHEMA-PLAN §A4).
 *
 * No open/close pair: a stateless server cannot clean up a sitting that a
 * crashed routine never closed, and the quests design already treats a
 * sitting as stamps on rows and counters, not a record of its own
 * (`lib/domain/ai/quests.ts`). So one call: find-or-continue the quest by
 * label against the charter's master ledger (stamping Sittings, Last
 * sitting, Status), then ADD this run's items / tokens / cost on the
 * server under compare-and-set, and derive Qualified from the quest
 * ledger's rows. Nothing the model asserts is stored as a total.
 *
 * Item rows go through garden_insert_rows / garden_update_rows into the
 * quest ledger this returns — one write path for rows.
 *
 * Creating a TABLE is beyond "write rows": a charter's first-ever master
 * ledger, or a brand-new quest (whose ledger is a new table), needs the
 * token's garden:write-files as well. Without it, the refusal lists the
 * quests that exist, so the run continues one instead.
 */

import type { z } from "zod";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { listCharters } from "@/lib/domain/ai/charters/registry";
import {
  MASTER_LEDGER_META_KEY,
  closeSitting,
  ensureMasterLedger,
  ensureQuest,
  listQuestLabels,
  tableColumnKeys,
} from "@/lib/domain/ai/quests";
import type { McpPrincipal } from "../auth";
import { hasCapability } from "../auth";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import { clearRun } from "../runs";
import type { recordSittingInput } from "../schemas";

type RecordSittingArgs = z.infer<typeof recordSittingInput>;

const COUNTERS = ["Sittings", "Items", "Qualified", "Tokens", "Est. cost", "Started", "Last sitting"] as const;

async function masterExists(userId: string, charterId: string): Promise<boolean> {
  const note = await prisma.contentNode.findFirst({
    where: { id: charterId, ownerId: userId, deletedAt: null },
    select: { notePayload: { select: { metadata: true } } },
  });
  const stamp = (note?.notePayload?.metadata as Record<string, unknown> | null | undefined)?.[MASTER_LEDGER_META_KEY];
  if (typeof stamp !== "string") return false;
  return !!(await prisma.contentNode.findFirst({ where: { id: stamp, ownerId: userId, contentType: "data", deletedAt: null }, select: { id: true } }));
}

export async function recordSitting(scope: McpScope, principal: McpPrincipal, args: RecordSittingArgs): Promise<McpToolResult> {
  try {
    const label = args.quest.trim().slice(0, 120);
    if (!label) return refuse("Name the quest: the ongoing matter this run worked on.");
    if (!Number.isFinite(args.items) || args.items < 0) return refuse("items must be a number of items, 0 or more.");
    for (const [name, value] of [["tokens", args.tokens], ["costUsd", args.costUsd]] as const) {
      if (value !== undefined && (!Number.isFinite(value) || value < 0)) return refuse(`${name} must be 0 or more when given.`);
    }

    // The charter: by id or exact title, among the charters this token reaches.
    const wanted = args.charter.trim().toLowerCase();
    const all = await listCharters(scope.userId);
    const charter = all.find((c) => c.id === args.charter.trim()) ?? all.find((c) => c.title.trim().toLowerCase() === wanted);
    if (!charter || !(await scope.nodeInScope(charter.id))) {
      return refuse(`No charter "${args.charter}" within this token's reach. garden_search with types ["charter"] lists the ones it reaches.`);
    }
    const canMakeTables = hasCapability(principal, "garden:write-files");

    if (!(await masterExists(scope.userId, charter.id)) && !canMakeTables) {
      return refuse(
        `"${charter.title}" has no master ledger yet, and creating one needs this token's "garden:write-files" capability. Run this charter once in the garden first (or ask the user for a token with Write files), then record sittings here.`,
        { missingCapability: "garden:write-files" }
      );
    }
    const master = await ensureMasterLedger(scope.userId, { contentId: charter.id, title: charter.title });
    if (!master) return refuse(`Could not open "${charter.title}"'s master ledger.`);

    const labels = await listQuestLabels(master.masterId, master.masterCols);
    const existing = labels.find((l) => l.toLowerCase() === label.toLowerCase());
    if (!existing && !canMakeTables) {
      return refuse(
        `"${charter.title}" has no quest "${label}", and starting one creates its ledger table, which needs this token's "garden:write-files" capability. ${
          labels.length > 0 ? `Continue one of its quests instead: ${labels.map((l) => `"${l}"`).join(", ")}.` : "It has no quests yet: start the first in the garden."
        }`,
        { missingCapability: "garden:write-files", quests: labels }
      );
    }

    const quest = await ensureQuest({
      userId: scope.userId,
      charterTitle: charter.title,
      charterId: charter.id,
      masterId: master.masterId,
      masterCols: master.masterCols,
      questLabel: existing ?? label,
      objective: args.objective?.trim() ?? "",
      targetFolderId: master.questHomeFolderId,
    });
    if (!quest) {
      return refuse(`"${charter.title}"'s master ledger refused the sitting stamp — a column the quest machinery needs is missing or locked. Tell the user; nothing was counted.`);
    }

    const ledgerCols = await tableColumnKeys(quest.questLedgerId);
    const counted = await closeSitting({
      userId: scope.userId,
      quest: { masterId: master.masterId, questRowId: quest.questRowId, questLedgerId: quest.questLedgerId, masterCols: master.masterCols, ledgerCols },
      totals: { items: Math.floor(args.items), tokens: args.tokens, costUsd: args.costUsd },
    });

    // The run is closed: its progress record has done its job.
    await clearRun(scope.userId, charter.id);

    // Read the master row back: the answer is what the ledger holds.
    const row = await prisma.dataRow.findFirst({ where: { id: quest.questRowId, tableId: master.masterId }, select: { data: true } });
    const d = (row?.data ?? {}) as Record<string, unknown>;
    const totals: Record<string, unknown> = {};
    for (const name of COUNTERS) {
      const key = master.masterCols[name];
      if (key && d[key] !== undefined) totals[name] = d[key];
    }
    const totalsText = Object.entries(totals).map(([k, v]) => `${k}: ${String(v)}`).join(" · ");
    const verb = quest.continued ? "Continued" : "Started";
    const text = `${verb} quest "${existing ?? label}" on "${charter.title}" and recorded this sitting${counted ? "" : " — but the counters could NOT be added (the master row changed repeatedly or refused the write); tell the user"}.
Totals now (read back from the master ledger): ${totalsText || "(none)"}
Item rows: write them into the quest ledger with garden_insert_rows / garden_update_rows (database "${quest.questLedgerId}").`;
    return ok(text, {
      charter: { id: charter.id, title: charter.title },
      quest: existing ?? label,
      continued: quest.continued,
      counted,
      masterLedgerId: master.masterId,
      questLedgerId: quest.questLedgerId,
      totals,
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:record_sitting_caught", summary: "garden_record_sitting failed", error });
    return internalError("garden_record_sitting", error, Object.keys(args));
  }
}
