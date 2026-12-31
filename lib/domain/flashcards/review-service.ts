import "server-only";

/**
 * The one review engine: which cards are due, and what a rating does to a
 * card. The app's routes (`/api/flashcards/queue`, `/review`) and the MCP
 * review tools both come through here, so a card reviewed in a chat has the
 * same history and schedule as one reviewed in the app.
 */

import { prisma } from "@/lib/database/client";
import { Prisma } from "@/lib/database/generated/prisma";
import { FLASHCARD_SELECT } from "./api";
import { syncStaleDataDecks } from "./from-data";
import { getEffectiveParameters, scheduleReview, type FsrsAuditLog } from "./fsrs";
import type { FlashcardRating, FlashcardReviewMode, FlashcardShownSide } from "./types";

export type ReviewCardRow = Prisma.FlashcardGetPayload<{ select: typeof FLASHCARD_SELECT }>;

/** New cards per queue (Anki convention): fresh material never drowns reviews. */
export const NEW_PER_QUEUE_CAP = 20;

export interface ReviewQueueInput {
  ownerId: string;
  /** Includes the deck's descendants. */
  deckId?: string | null;
  cardIds?: string[] | null;
  /** When present, only cards made from these items (a folder-limited token). */
  sourceContentIds?: string[] | null;
  limit: number;
  includeNew: boolean;
}

export interface ReviewQueue {
  /** False only when `deckId` was given and is not the owner's live deck. */
  deckFound: boolean;
  cards: ReviewCardRow[];
  dueCount: number;
  newCount: number;
}

export async function loadReviewQueue(input: ReviewQueueInput): Promise<ReviewQueue> {
  const { ownerId, deckId, cardIds, sourceContentIds, limit, includeNew } = input;
  const now = new Date();

  // Review against a deck includes everything beneath it.
  let deckIdFilter: string[] | null = null;
  if (deckId) {
    const root = await prisma.flashcardDeck.findFirst({
      where: { id: deckId, ownerId, deletedAt: null },
      select: { id: true, path: true },
    });
    if (!root) return { deckFound: false, cards: [], dueCount: 0, newCount: 0 };
    const descendants = await prisma.flashcardDeck.findMany({
      where: {
        ownerId,
        deletedAt: null,
        OR: [{ id: root.id }, { path: { startsWith: `${root.path}/` } }],
      },
      select: { id: true },
    });
    deckIdFilter = descendants.map((d) => d.id);
  }

  // Database-derived decks are synced first, so a session sees the table's
  // current rows. Staleness-gated, best-effort: a failing table never blocks.
  try {
    await syncStaleDataDecks(ownerId, deckIdFilter ? { deckIds: deckIdFilter } : {});
  } catch {
    // Review starts regardless.
  }

  const baseWhere: Prisma.FlashcardWhereInput = {
    ownerId,
    deletedAt: null,
    state: { notIn: ["suspended", "archived"] },
    ...(deckIdFilter ? { deckId: { in: deckIdFilter } } : {}),
    ...(cardIds ? { id: { in: cardIds } } : {}),
    ...(sourceContentIds ? { sourceContentId: { in: sourceContentIds } } : {}),
  };

  // Due cards get the full budget; new cards are capped and fall off first.
  const newLimit = includeNew ? Math.min(limit, NEW_PER_QUEUE_CAP) : 0;
  const [dueCards, newCards]: [ReviewCardRow[], ReviewCardRow[]] = await Promise.all([
    prisma.flashcard.findMany({
      where: { ...baseWhere, state: { in: ["learning", "review", "relearning"] }, due: { lte: now } },
      select: FLASHCARD_SELECT,
      orderBy: [{ due: "asc" }, { lastReviewedAt: "asc" }],
      take: limit,
    }),
    newLimit > 0
      ? prisma.flashcard.findMany({
          where: { ...baseWhere, state: "new" },
          select: FLASHCARD_SELECT,
          orderBy: [{ createdAt: "asc" }],
          take: newLimit,
        })
      : Promise.resolve<ReviewCardRow[]>([]),
  ]);

  return {
    deckFound: true,
    cards: [...dueCards, ...newCards].slice(0, limit),
    dueCount: dueCards.length,
    newCount: newCards.length,
  };
}

/** What the card looked like when it was shown, to the person who is rating it. */
export interface CardVersion {
  reps: number;
  lastReviewedAt: Date | null;
}

export interface ScoredReviewInput {
  ownerId: string;
  card: ReviewCardRow;
  rating: FlashcardRating;
  reviewMode: FlashcardReviewMode;
  shownSide: FlashcardShownSide;
  responseTimeMs: number;
  /**
   * Record only if the card is still at this version. A retried or repeated
   * rating then records nothing: one rating, one attempt, one schedule step.
   */
  expect?: CardVersion | null;
}

export interface ScoredReview {
  /** False only when `expect` no longer matched; nothing was written. */
  recorded: boolean;
  card: ReviewCardRow | null;
  log: FsrsAuditLog | null;
}

/** The caller has already checked ownership and that the card is not held. */
export async function recordScoredReview(input: ScoredReviewInput): Promise<ScoredReview> {
  const { ownerId, card, rating, reviewMode, shownSide, responseTimeMs, expect } = input;

  const user = await prisma.user.findUniqueOrThrow({
    where: { id: ownerId },
    select: { fsrsParameters: true, desiredRetention: true, fsrsMaxInterval: true },
  });
  const now = new Date();
  const schedule = scheduleReview({
    card: {
      state: card.state,
      due: card.due,
      stability: card.stability,
      difficulty: card.difficulty,
      elapsedDays: card.elapsedDays,
      scheduledDays: card.scheduledDays,
      reps: card.reps,
      lapses: card.lapses,
      learningSteps: card.learningSteps,
      lastReviewedAt: card.lastReviewedAt,
    },
    rating,
    now,
    parameters: getEffectiveParameters(user),
  });

  // The column stores microseconds and a Date holds milliseconds, so the
  // version match is a one-millisecond window, not equality.
  const at = expect?.lastReviewedAt ?? null;
  const version: Prisma.FlashcardWhereInput = expect
    ? { reps: expect.reps, lastReviewedAt: at ? { gte: at, lt: new Date(at.getTime() + 1) } : null }
    : {};

  return prisma.$transaction(async (tx) => {
    // The card is written FIRST: its row lock makes a concurrent rating wait,
    // then find the version moved on.
    const { count } = await tx.flashcard.updateMany({
      where: { id: card.id, ownerId, ...version },
      data: {
        state: schedule.next.state,
        due: schedule.next.due,
        stability: schedule.next.stability,
        difficulty: schedule.next.difficulty,
        elapsedDays: schedule.next.elapsedDays,
        scheduledDays: schedule.next.scheduledDays,
        reps: schedule.next.reps,
        lapses: schedule.next.lapses,
        learningSteps: schedule.next.learningSteps,
        lastReviewedAt: now,
      },
    });
    if (count === 0) return { recorded: false, card: null, log: null };

    await tx.flashcardReviewAttempt.create({
      data: {
        flashcardId: card.id,
        ownerId,
        // Legacy column, kept for back-compat aggregates only.
        outcome: schedule.next.state === "review" && rating === "easy" ? "mastered" : "review",
        reviewMode,
        shownSide,
        responseTimeMs: Number.isFinite(responseTimeMs)
          ? Math.max(0, Math.trunc(responseTimeMs))
          : null,
        rating,
        stateBefore: schedule.log.previousState,
        stateAfter: schedule.log.nextState,
        previousDue: schedule.log.previousDue,
        scheduledDue: schedule.log.scheduledDue,
        previousStability: schedule.log.previousStability,
        newStability: schedule.log.newStability,
        previousDifficulty: schedule.log.previousDifficulty,
        newDifficulty: schedule.log.newDifficulty,
      },
    });

    const updated = await tx.flashcard.findUniqueOrThrow({
      where: { id: card.id },
      select: FLASHCARD_SELECT,
    });
    return { recorded: true, card: updated, log: schedule.log };
  });
}
