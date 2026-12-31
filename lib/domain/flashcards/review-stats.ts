import "server-only";

/**
 * Review metrics (#413): read-only totals from committed, graded attempts.
 * It writes nothing and returns no card text.
 *
 * A deck filter goes by the deck each card is in NOW: an attempt doesn't
 * record the deck it was graded in, so a moved card's earlier reviews follow
 * it. Every deck-scoped result says so (`deckAttribution`).
 */

import { prisma } from "@/lib/database/client";
import { isWithin } from "./organize-pure";
import {
  isTimeZone,
  resolveInterval,
  tallyReviews,
  type Rating,
  type ReviewTotals,
} from "./review-stats-pure";

export interface ReviewStatsInput {
  timezone: string;
  from?: string;
  to?: string;
  deckId?: string;
  includeSubdecks?: boolean;
}

export interface ReviewStats extends Omit<ReviewTotals, "byDeck" | "lastReviewedAt"> {
  asOf: string;
  timezone: string;
  fromDate: string;
  toDate: string;
  startUtc: string;
  endUtc: string;
  lastReviewedAt: string | null;
  byDeck: Array<{ deckId: string; path: string; events: number; uniqueCards: number }>;
  /** Cards due at `asOf` (new ones included), by the app's own rule. */
  dueNow: number;
  newCards: number;
  deck: { id: string; path: string; includeSubdecks: boolean } | null;
  deckAttribution: "current_deck";
}

/** Flat: `error` means no numbers were computed, which is not the same as zero. */
export interface ReviewStatsResult {
  error?: string;
  stats?: ReviewStats;
}

export async function getReviewStats(
  userId: string,
  input: ReviewStatsInput,
  now: Date = new Date(),
): Promise<ReviewStatsResult> {
  const timezone = input.timezone.trim();
  if (!isTimeZone(timezone)) {
    return { error: `"${input.timezone}" is not a time zone. Use an IANA name such as "America/Denver".` };
  }
  const interval = resolveInterval(input, timezone, now);
  if (interval.error) return { error: interval.error };

  const decks = await prisma.flashcardDeck.findMany({
    where: { ownerId: userId },
    select: { id: true, parentDeckId: true, path: true, deletedAt: true },
  });
  const byId = new Map(decks.map((d) => [d.id, d]));

  const includeSubdecks = input.includeSubdecks ?? true;
  let deck: ReviewStats["deck"] = null;
  let deckIds: string[] | null = null;
  if (input.deckId) {
    const found = byId.get(input.deckId);
    if (!found || found.deletedAt) return { error: `There is no deck ${input.deckId}.` };
    deck = { id: found.id, path: found.path, includeSubdecks };
    deckIds = includeSubdecks
      ? decks.filter((d) => !d.deletedAt && isWithin(byId, d.id, found.id)).map((d) => d.id)
      : [found.id];
  }
  const inDecks = deckIds ? { deckId: { in: deckIds } } : {};

  const grouped = await prisma.flashcardReviewAttempt.groupBy({
    by: ["flashcardId", "rating"],
    where: {
      ownerId: userId,
      rating: { not: null },
      createdAt: { gte: interval.start, lt: interval.end },
      ...(deckIds ? { flashcard: inDecks } : {}),
    },
    _count: { _all: true },
    _max: { createdAt: true },
  });
  const groups = grouped.map((g) => ({
    flashcardId: g.flashcardId,
    rating: g.rating as Rating,
    events: g._count._all,
    lastAt: g._max.createdAt as Date,
  }));

  // Soft-deleted cards are included: their reviews did happen.
  const cards = groups.length
    ? await prisma.flashcard.findMany({
        where: { ownerId: userId, id: { in: [...new Set(groups.map((g) => g.flashcardId))] } },
        select: { id: true, deckId: true },
      })
    : [];
  const totals = tallyReviews(groups, new Map(cards.map((c) => [c.id, c.deckId])));

  const due = {
    ownerId: userId,
    deletedAt: null,
    state: { notIn: ["suspended" as const, "archived" as const] },
    due: { lte: now },
    ...inDecks,
  };
  const [dueNow, newCards] = await Promise.all([
    prisma.flashcard.count({ where: due }),
    prisma.flashcard.count({ where: { ownerId: userId, deletedAt: null, state: "new", ...inDecks } }),
  ]);

  return {
    stats: {
      ...totals,
      asOf: now.toISOString(),
      timezone,
      fromDate: interval.fromDate!,
      toDate: interval.toDate!,
      startUtc: interval.start!.toISOString(),
      endUtc: interval.end!.toISOString(),
      lastReviewedAt: totals.lastReviewedAt?.toISOString() ?? null,
      byDeck: totals.byDeck.map((d) => ({ ...d, path: byId.get(d.deckId)?.path ?? d.deckId })),
      dueNow,
      newCards,
      deck,
      deckAttribution: "current_deck",
    },
  };
}
