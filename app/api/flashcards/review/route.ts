import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/database/client";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { FLASHCARD_SELECT, toFlashcardDto } from "@/lib/domain/flashcards";
import { recordScoredReview } from "@/lib/domain/flashcards/review-service";
import type {
  FlashcardRating,
  FlashcardReviewMode,
  FlashcardShownSide,
} from "@/lib/domain/flashcards";

// POST /api/flashcards/review
//
// FSRS-scheduled review submission. Replaces the legacy binary
// outcome workflow on /api/flashcards/[id]/review (which stays for
// back-compat during the UI migration).
//
// Body:
//   - cardId (required)
//   - rating: "again" | "hard" | "good" | "easy" (required for scored
//     review; omit for reference-mode skim)
//   - reviewMode: "front_to_back" | "back_to_front" | "random" |
//     "reference" (default "front_to_back")
//   - shownSide: "front" | "back" (default "front")
//   - responseTimeMs: optional integer
//
// Behavior:
//   - When rating is present and reviewMode != "reference": logs a full
//     FSRS audit row to FlashcardReviewAttempt, runs the scheduler, and
//     updates the Flashcard's due/state/stability/etc.
//   - When reviewMode === "reference" (with or without rating): logs an
//     attempt row with rating IS NULL and does NOT touch the card's
//     schedule. This is how inline-block "reference mode" skims are
//     captured without polluting the user's queue.
//
// Returns:
//   {
//     card: <updated FlashcardDto>,
//     log: { previousState, nextState, previousDue, scheduledDue, ... },
//     nextCardId: string | null   // convenience for review sessions
//   }
//
// Refuses to score suspended/archived cards (400) — those are explicit
// user holds. Refuses to score reference-mode with a rating mismatch.
const VALID_RATINGS: ReadonlyArray<FlashcardRating> = ["again", "hard", "good", "easy"];
const VALID_MODES: ReadonlyArray<FlashcardReviewMode> = [
  "front_to_back",
  "back_to_front",
  "random",
  "reference",
];

function parseRating(value: unknown): FlashcardRating | null {
  return typeof value === "string" && (VALID_RATINGS as readonly string[]).includes(value)
    ? (value as FlashcardRating)
    : null;
}

function parseReviewMode(value: unknown): FlashcardReviewMode {
  return typeof value === "string" && (VALID_MODES as readonly string[]).includes(value)
    ? (value as FlashcardReviewMode)
    : "front_to_back";
}

function parseShownSide(value: unknown): FlashcardShownSide {
  return value === "back" ? "back" : "front";
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireAuth();
    const body = (await request.json()) as Record<string, unknown>;

    const cardId = typeof body.cardId === "string" ? body.cardId : "";
    if (!cardId) {
      return NextResponse.json(
        { success: false, error: { code: "INVALID_INPUT", message: "cardId is required." } },
        { status: 400 },
      );
    }

    const rating = parseRating(body.rating);
    const reviewMode = parseReviewMode(body.reviewMode);
    const shownSide = parseShownSide(body.shownSide);
    const responseTimeMs = Number(body.responseTimeMs);
    const isReference = reviewMode === "reference";

    if (!isReference && !rating) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "INVALID_INPUT",
            message: "rating is required for scored review. Use reviewMode='reference' to skim.",
          },
        },
        { status: 400 },
      );
    }

    const card = await prisma.flashcard.findFirst({
      where: { id: cardId, ownerId: session.user.id, deletedAt: null },
      select: FLASHCARD_SELECT,
    });
    if (!card) {
      return NextResponse.json(
        { success: false, error: { code: "NOT_FOUND", message: "Flashcard not found." } },
        { status: 404 },
      );
    }

    if (!isReference && (card.state === "suspended" || card.state === "archived")) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "INVALID_STATE",
            message: `Cannot score a card in state '${card.state}'. Unsuspend/unarchive first.`,
          },
        },
        { status: 400 },
      );
    }

    // Reference-mode skim: log the attempt, never call the scheduler. rating
    // is NULL so the optimizer filters the row out.
    const skim = async () => {
      const [, updated] = await prisma.$transaction([
        prisma.flashcardReviewAttempt.create({
          data: {
            flashcardId: card.id,
            ownerId: session.user.id,
            outcome: "review", // legacy column, populated to keep schema NOT NULL happy
            reviewMode,
            shownSide,
            responseTimeMs: Number.isFinite(responseTimeMs)
              ? Math.max(0, Math.trunc(responseTimeMs))
              : null,
            // rating omitted ⇒ NULL
          },
        }),
        // Touch lastViewedAt + viewCount but NOT the schedule.
        prisma.flashcard.update({
          where: { id: card.id },
          data: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
          select: FLASHCARD_SELECT,
        }),
      ]);
      return { card: updated, log: null };
    };

    const result = isReference
      ? await skim()
      : await recordScoredReview({
          ownerId: session.user.id,
          card,
          rating: rating!,
          reviewMode,
          shownSide,
          responseTimeMs,
        });

    // Look up the next due card (excluding the one we just scored, since
    // it's no longer due). Scoped to the same deck so multi-deck review
    // sessions don't accidentally jump contexts. Returns null when the
    // session is done — the UI shows the "caught up" state.
    const nextCard = await prisma.flashcard.findFirst({
      where: {
        ownerId: session.user.id,
        deletedAt: null,
        id: { not: card.id },
        state: { in: ["new", "learning", "review", "relearning"] },
        ...(card.deckId ? { deckId: card.deckId } : {}),
        OR: [{ due: { lte: new Date() } }, { state: "new" }],
      },
      select: { id: true },
      orderBy: [{ due: "asc" }],
    });

    return NextResponse.json({
      success: true,
      data: {
        card: toFlashcardDto(result.card),
        log: result.log,
        nextCardId: nextCard?.id ?? null,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to record review";
    return NextResponse.json(
      { success: false, error: { code: "SERVER_ERROR", message } },
      { status: message.includes("Authentication") ? 401 : 500 },
    );
  }
}
