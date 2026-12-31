import "server-only";

/**
 * Flashcards over MCP: `garden_review_stats` (#413), `garden_flashcard_decks`
 * and `garden_organize_flashcards` (#414).
 *
 * The judging and the queries are in `lib/domain/flashcards/`; this file adds
 * what is MCP's: the token's reach, the user's request in their words, the
 * wording of results and a notice in the user's inbox. Decks aren't in
 * folders, so a connection limited to folders gets nothing here.
 */

import type { z } from "zod";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { getReviewStats } from "@/lib/domain/flashcards/review-stats";
import { sideText } from "@/lib/domain/flashcards/card-edit-pure";
import { isTiptapDoc } from "@/lib/domain/flashcards/content";
import { stripPrivateContent } from "@/lib/domain/content/private-content";
import {
  applyFlashcardMove,
  cardExcerpt,
  previewFlashcardMove,
  type MovePreview,
} from "@/lib/domain/flashcards/organize-service";
import { ROOT, type OrganizePlan, type OrganizeRequest } from "@/lib/domain/flashcards/organize-pure";
import type { McpPrincipal } from "../auth";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import type { flashcardDecksInput, organizeFlashcardsInput, reviewStatsInput } from "../schemas";
import { notify } from "./organize";

const FOLDER_LIMITED =
  "This connection is limited to certain folders, and flashcard decks aren't in folders, so nothing was read. Ask the user for a connection without a folder limit.";

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export async function reviewStatsForAi(scope: McpScope, args: z.infer<typeof reviewStatsInput>): Promise<McpToolResult> {
  try {
    if (!scope.wholeGarden) return refuse(FOLDER_LIMITED);
    const { stats, error } = await getReviewStats(scope.userId, args);
    if (error || !stats) return refuse(`${error} No numbers were computed, so this says nothing about whether cards were reviewed.`);

    const { byRating } = stats;
    const days = stats.fromDate === stats.toDate ? stats.fromDate : `${stats.fromDate} to ${stats.toDate}`;
    const where = stats.deck ? ` in ${stats.deck.path}${stats.deck.includeSubdecks ? " and its subdecks" : ""}` : "";
    const lines = [
      `${days} (${stats.timezone})${where}: ${count(stats.events, "graded review")}, ${count(stats.uniqueCards, "different card")}. A complete count as of ${stats.asOf}.`,
    ];
    if (stats.events > 0) {
      lines.push(
        `again ${byRating.again} · hard ${byRating.hard} · good ${byRating.good} · easy ${byRating.easy} · last ${stats.lastReviewedAt}`,
        ...stats.byDeck.slice(0, 30).map((d) => `- ${d.path} [${d.deckId}]: ${d.events} graded, ${count(d.uniqueCards, "card")}`),
      );
      if (stats.byDeck.length > 30) lines.push(`(${stats.byDeck.length - 30} more decks; the totals above include them.)`);
    }
    lines.push(`Due now: ${stats.dueNow} (${stats.newCards} never reviewed).`);
    if (stats.deck || stats.byDeck.length) {
      lines.push("Decks are where each card is NOW: reviews of a card that was later moved count under its new deck.");
    }
    return ok(lines.join("\n"), { status: "ok", ...stats });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:review_stats_caught", summary: "garden_review_stats failed", error });
    return internalError("garden_review_stats", error, Object.keys(args));
  }
}

export async function flashcardDecksForAi(scope: McpScope, args: z.infer<typeof flashcardDecksInput>): Promise<McpToolResult> {
  try {
    if (!scope.wholeGarden) return refuse(FOLDER_LIMITED);
    const ownerId = scope.userId;
    if (args.cardId) {
      const card = await prisma.flashcard.findFirst({
        where: { id: args.cardId, ownerId, deletedAt: null },
        select: { id: true, deckId: true, frontContent: true, backContent: true, frontLabel: true, backLabel: true },
      });
      if (!card) return refuse(`There is no card ${args.cardId}.`);
      // Whole and with its line breaks, so an edit made from it loses nothing.
      const whole = (side: unknown) => sideText(isTiptapDoc(side) ? stripPrivateContent(side) : side);
      const front = whole(card.frontContent);
      const back = whole(card.backContent);
      return ok(`Card ${card.id} in deck ${card.deckId}\n${card.frontLabel}: ${front}\n${card.backLabel}: ${back}`, {
        cardId: card.id,
        deckId: card.deckId,
        front,
        back,
      });
    }
    const offset = Math.max(0, Math.trunc(args.offset ?? 0));
    const limit = Math.min(200, Math.max(1, Math.trunc(args.limit ?? 50)));
    const decks = await prisma.flashcardDeck.findMany({
      where: { ownerId, deletedAt: null },
      select: { id: true, parentDeckId: true, name: true, path: true },
      orderBy: { path: "asc" },
    });
    const more = (total: number, shown: number) =>
      offset + shown < total ? `\nMore: call again with offset ${offset + shown} (${total} in all).` : "";

    if (!args.deckId) {
      const where = { ownerId, deletedAt: null };
      const [all, due] = await Promise.all([
        prisma.flashcard.groupBy({ by: ["deckId"], where, _count: { _all: true } }),
        prisma.flashcard.groupBy({
          by: ["deckId"],
          where: { ...where, due: { lte: new Date() }, state: { notIn: ["suspended", "archived"] } },
          _count: { _all: true },
        }),
      ]);
      const cardsIn = new Map(all.map((g) => [g.deckId, g._count._all]));
      const dueIn = new Map(due.map((g) => [g.deckId, g._count._all]));
      const page = decks.slice(offset, offset + limit).map((d) => ({
        deckId: d.id,
        parentDeckId: d.parentDeckId,
        name: d.name,
        path: d.path,
        cards: cardsIn.get(d.id) ?? 0,
        due: dueIn.get(d.id) ?? 0,
      }));
      if (decks.length === 0) return ok("There are no flashcard decks yet.", { decks: [], total: 0 });
      return ok(
        `${count(decks.length, "deck")} (path [deck id]: cards of its own, due):\n` +
          page.map((d) => `- ${d.path} [${d.deckId}]: ${d.cards}, ${d.due} due`).join("\n") +
          more(decks.length, page.length),
        { decks: page, total: decks.length },
      );
    }

    const deck = decks.find((d) => d.id === args.deckId);
    if (!deck) return refuse(`There is no deck ${args.deckId}.`);
    const inside = args.includeSubdecks
      ? decks.filter((d) => d.id === deck.id || d.path.startsWith(`${deck.path}/`))
      : [deck];
    const pathOf = new Map(inside.map((d) => [d.id, d.path]));
    const where = { ownerId, deletedAt: null, deckId: { in: inside.map((d) => d.id) } };
    const [total, cards] = await Promise.all([
      prisma.flashcard.count({ where }),
      prisma.flashcard.findMany({
        where,
        select: { id: true, deckId: true, frontContent: true, state: true, due: true, noteId: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: offset,
        take: limit,
      }),
    ]);
    const page = cards.map((c) => ({
      cardId: c.id,
      deckId: c.deckId,
      front: cardExcerpt(c.frontContent),
      state: c.state,
      due: c.due.toISOString().slice(0, 10),
      clozeGroup: c.noteId,
    }));
    return ok(
      `${count(total, "card")} in ${deck.path}${args.includeSubdecks ? " and its subdecks" : ""} [card id · deck · state · due · front]:\n` +
        page.map((c) => `- ${c.cardId} · ${pathOf.get(c.deckId)} · ${c.state} · ${c.due} · ${c.front}`).join("\n") +
        more(total, page.length),
      { deck: { deckId: deck.id, path: deck.path }, cards: page, total },
    );
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:flashcard_decks_caught", summary: "garden_flashcard_decks failed", error });
    return internalError("garden_flashcard_decks", error, Object.keys(args));
  }
}

const thing = (plan: OrganizePlan, n: number) => count(n, plan.kind === "cards" ? "card" : "deck");

/** What a plan leaves where it is, in words. */
function leftAlone(plan: OrganizePlan): string[] {
  const lines: string[] = [];
  if (plan.alreadyThere.length) lines.push(`${thing(plan, plan.alreadyThere.length)} already in ${plan.destinationPath}.`);
  if (plan.skipped.length) {
    lines.push(`${thing(plan, plan.skipped.length)} left alone: no longer where onlyIfIn says (moved since).`);
  }
  return lines;
}

function planResult({ plan, fronts, siblingsLeftBehind }: MovePreview, stale: boolean): McpToolResult {
  const data = {
    status: stale ? "stale" : "planned",
    moves: plan.moves,
    alreadyThere: plan.alreadyThere,
    skipped: plan.skipped,
    createDeck: plan.createDeck?.path ?? null,
    fingerprint: plan.fingerprint,
  };
  if (plan.moves.length === 0) {
    return ok(["Nothing to move.", ...leftAlone(plan)].join("\n"), data);
  }
  const lines = [
    stale
      ? "NOTHING WAS MOVED: things changed since that plan (or the fingerprint is wrong). Here is the current plan; show it to the user again."
      : `Plan only, nothing moved yet. ${thing(plan, plan.moves.length)} would move.`,
    ...(plan.createDeck ? [`A new deck "${plan.createDeck.path}" would be created.`] : []),
    ...plan.moves.map((m) => {
      const label = fronts.get(m.id);
      return label ? `- "${label}" [${m.id}]: ${m.fromPath} → ${m.toPath}` : `- ${m.fromPath} → ${m.toPath} [${m.id}]`;
    }),
    ...leftAlone(plan),
    ...(siblingsLeftBehind
      ? [`${count(siblingsLeftBehind, "other cloze card")} from the same source would stay behind.`]
      : []),
    "Card content, due dates, intervals and review history don't change.",
    `To do it, repeat this call with mode "apply" and fingerprint "${plan.fingerprint}".`,
  ];
  const result = ok(lines.join("\n"), data);
  return stale ? { ...result, isError: true } : result;
}

export async function organizeFlashcardsForAi(
  scope: McpScope,
  principal: McpPrincipal,
  args: z.infer<typeof organizeFlashcardsInput>,
): Promise<McpToolResult> {
  try {
    if (!scope.wholeGarden) return refuse(FOLDER_LIMITED);
    if (!args.userRequest.trim()) {
      return refuse("This runs only on the user's request: put what they asked, in their words, in userRequest.");
    }
    const request: OrganizeRequest = {
      cardIds: args.cardIds,
      deckIds: args.deckIds,
      to: args.to,
      newDeckName: args.newDeckName,
      onlyIfIn: args.onlyIfIn,
    };

    if (args.mode !== "apply") {
      const preview = await previewFlashcardMove(scope.userId, request);
      return preview.plan.refusal ? refuse(preview.plan.refusal) : planResult(preview, false);
    }
    if (!args.fingerprint) return refuse('Apply needs the fingerprint from a plan: call with mode "plan" first.');

    const outcome = await applyFlashcardMove(scope.userId, request, args.fingerprint);
    const { plan } = outcome;
    if (outcome.status === "refused") return refuse(plan.refusal!);
    if (outcome.status === "stale") return planResult(await previewFlashcardMove(scope.userId, request), true);
    if (outcome.status === "unchanged") {
      return ok(["Nothing was moved.", ...leftAlone(plan)].join("\n"), { status: "unchanged", moved: [] });
    }

    const moved = plan.moves.map((m) => m.id);
    const lines = [
      `Moved ${thing(plan, moved.length)} to ${plan.destinationPath === "(top level)" ? "the top level" : plan.destinationPath}.`,
      ...(outcome.createdDeckId ? [`Created the deck "${plan.createDeck!.path}" [${outcome.createdDeckId}].`] : []),
      ...leftAlone(plan),
      `To undo, call garden_organize_flashcards with each of these (plan, then apply)${outcome.createdDeckId ? "; the new deck stays, empty" : ""}:`,
      ...outcome.undo.map((u) => JSON.stringify(u)),
    ];
    const text = lines.join("\n");
    await notify(scope, principal, `MCP moved ${thing(plan, moved.length)}`, args.userRequest, {
      changed: moved.length,
      text: `Moved ${thing(plan, moved.length)} to ${plan.destinationId === null && !plan.createDeck ? ROOT : plan.destinationPath}.`,
    });
    return ok(text, {
      status: "moved",
      moved,
      createdDeckId: outcome.createdDeckId ?? null,
      undo: outcome.undo,
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:organize_flashcards_caught", summary: "garden_organize_flashcards failed", error });
    return internalError("garden_organize_flashcards", error, Object.keys(args));
  }
}
