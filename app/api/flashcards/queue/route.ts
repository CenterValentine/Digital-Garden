import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { toFlashcardDto } from "@/lib/domain/flashcards";
import { loadReviewQueue } from "@/lib/domain/flashcards/review-service";

// GET /api/flashcards/queue?deckId=...&cardIds=a,b,c&limit=20&includeNew=true
//
// Returns cards due for review, ordered by FSRS priority:
//   1. Review-state cards that are overdue (lapses + age the hardest)
//   2. Learning / relearning cards that are due
//   3. New cards (limited so a session isn't drowned in 200 new cards)
//
// Filters:
//   - deckId: scope to one deck (and its descendants via path prefix)
//   - cardIds: scope to a specific subset (used by the editor block's
//     Play overlay when a block pins specific cards)
//   - includeNew=false: omit new-state cards (review-only session)
//
// Suspended and archived cards are always excluded — they're the user's
// explicit "hold" signal to the scheduler.
export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth();
    const ownerId = session.user.id;
    const { searchParams } = new URL(request.url);

    const limit = Math.min(
      Math.max(Number.parseInt(searchParams.get("limit") ?? "20", 10) || 20, 1),
      200,
    );
    const includeNew = searchParams.get("includeNew") !== "false";
    const deckId = searchParams.get("deckId");
    const cardIdsParam = searchParams.get("cardIds");
    const cardIds = cardIdsParam ? cardIdsParam.split(",").filter(Boolean) : null;

    const queue = await loadReviewQueue({ ownerId, deckId, cardIds, limit, includeNew });
    if (!queue.deckFound) {
      return NextResponse.json(
        { success: false, error: { code: "NOT_FOUND", message: "Deck not found." } },
        { status: 404 },
      );
    }
    const data = queue.cards.map((card) => toFlashcardDto(card));

    return NextResponse.json({
      success: true,
      data,
      meta: {
        dueCount: queue.dueCount,
        newCount: queue.newCount,
        limit,
        // When a session asks "is there anything due RIGHT NOW," even an
        // empty queue is informative — caller can decide to show "all
        // caught up" UI rather than retry.
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load queue";
    return NextResponse.json(
      { success: false, error: { code: "SERVER_ERROR", message } },
      { status: message.includes("Authentication") ? 401 : 500 },
    );
  }
}
