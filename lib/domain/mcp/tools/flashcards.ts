import "server-only";

/**
 * Flashcard review over MCP. The schedule is the app's own
 * (`lib/domain/flashcards/review-service.ts`); this module decides what an
 * assistant may see and record.
 *
 *  - Answers are NOT in what the model reads until it asks for one card's.
 *    The review card gets them in `_meta`, which goes to the View alone.
 *  - A rating is recorded only as the user's (`userChoseRating`), and only
 *    once per showing of a card (the stamp).
 *  - Decks aren't folder items, so a folder-limited token reaches only the
 *    cards made from items it can read (the rule chats follow).
 */

import { prisma } from "@/lib/database/client";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { FLASHCARD_SELECT } from "@/lib/domain/flashcards/api";
import {
  cardSideText,
  cardStamp,
  dueIn,
  parseCardStamp,
  reviewableAsText,
  shownSideFor,
  userChoseRating,
} from "@/lib/domain/flashcards/chat-review";
import { normalizeTiptapDoc } from "@/lib/domain/flashcards/content";
import { loadReviewQueue, recordScoredReview, type ReviewCardRow } from "@/lib/domain/flashcards/review-service";
import type { FlashcardRating, FlashcardSettingsReviewMode } from "@/lib/domain/flashcards/types";
import { getUserSettings } from "@/lib/features/settings/operations";
import { REVIEW_META_KEY, type ReviewCardFace } from "../cards/review-card";
import type { McpScope } from "../jurisdiction";
import { ok, refuse, type McpToolResult } from "../results";

/** The app's session size. */
const DEFAULT_SESSION = 20;
/** Fetched past the session size, so picture and sound cards don't empty it. */
const FETCH_LIMIT = 100;
/** A card side longer than this is cut in what the model reads. */
const MODEL_SIDE_CHARS = 600;

const clip = (text: string) => (text.length > MODEL_SIDE_CHARS ? `${text.slice(0, MODEL_SIDE_CHARS)}…` : text);

async function reviewMode(userId: string): Promise<FlashcardSettingsReviewMode> {
  return (await getUserSettings(userId)).flashcards?.defaultReviewMode ?? "front_to_back";
}

/** null = every card; otherwise the items a folder-limited token can read. */
async function reachableSources(scope: McpScope): Promise<string[] | null> {
  if (scope.wholeGarden) return null;
  return [...((await scope.subtreeIds()) ?? [])];
}

/** The card as it is shown now: which side first, and both sides as text. */
function faces(card: ReviewCardRow, mode: FlashcardSettingsReviewMode, reps: number = card.reps) {
  const shownSide = shownSideFor(mode, card.id, reps);
  const front = { label: card.frontLabel, side: cardSideText(normalizeTiptapDoc(card.frontContent)) };
  const back = { label: card.backLabel, side: cardSideText(normalizeTiptapDoc(card.backContent)) };
  const [prompt, answer] = shownSide === "front" ? [front, back] : [back, front];
  const answerText = answer.side.hasPicture ? `${answer.side.text}\n(picture in the app)` : answer.side.text;
  return { shownSide, prompt, answer, answerText };
}

/** One card, only if this token may see and rate it. */
async function reachableCard(scope: McpScope, rawId: string): Promise<{ card?: ReviewCardRow; problem?: string }> {
  const id = normalizeContentId(rawId);
  const sources = await reachableSources(scope);
  const card = id
    ? await prisma.flashcard.findFirst({
        where: { id, ownerId: scope.userId, deletedAt: null, ...(sources ? { sourceContentId: { in: sources } } : {}) },
        select: FLASHCARD_SELECT,
      })
    : null;
  if (!card) return { problem: "There is no such flashcard within reach of this connection." };
  if (card.state === "suspended" || card.state === "archived") {
    return { problem: `That card is ${card.state}. The user can turn it back on in the app.` };
  }
  return { card };
}

/** A deck by id, path or name. Not found lists the decks there are. */
async function resolveDeck(ownerId: string, ref: string): Promise<{ id?: string; problem?: string }> {
  const decks = await prisma.flashcardDeck.findMany({
    where: { ownerId, deletedAt: null },
    select: { id: true, name: true, path: true },
    orderBy: { path: "asc" },
  });
  const wanted = ref.trim().toLowerCase();
  const exact = decks.filter((d) => d.id === wanted || d.path.toLowerCase() === wanted);
  const matches = exact.length ? exact : decks.filter((d) => d.name.toLowerCase() === wanted);
  if (matches.length === 1) return { id: matches[0].id };
  const list = (matches.length ? matches : decks).slice(0, 30).map((d) => d.path).join(", ");
  return {
    problem: matches.length
      ? `More than one deck is called "${ref}": ${list}. Pass one of these paths.`
      : `There is no deck "${ref}". Decks: ${list || "none yet"}.`,
  };
}

async function reveal(scope: McpScope, rawId: string): Promise<McpToolResult> {
  const { card, problem } = await reachableCard(scope, rawId);
  if (!card) return refuse(problem!);
  const { answer, answerText } = faces(card, await reviewMode(scope.userId));
  return ok(
    `${answer.label}: ${clip(answerText)}\n\nAsk the user to rate their recall (again, hard, good, easy), then call garden_grade_flashcard with their words.`,
    { cardId: card.id, answer: clip(answerText), label: answer.label },
  );
}

export async function reviewFlashcards(
  scope: McpScope,
  args: { deck?: string; limit?: number; reveal?: string },
): Promise<McpToolResult> {
  if (args.reveal) return reveal(scope, args.reveal);

  let deckId: string | null = null;
  if (args.deck) {
    const deck = await resolveDeck(scope.userId, args.deck);
    // The problem text names the user's decks, which a folder-limited token
    // is not owed.
    if (!deck.id) {
      return refuse(scope.wholeGarden ? deck.problem! : `"${args.deck}" doesn't name one deck. Pass its exact path, or leave deck out.`);
    }
    deckId = deck.id;
  }

  const mode = await reviewMode(scope.userId);
  const sources = await reachableSources(scope);
  const queue = await loadReviewQueue({ ownerId: scope.userId, deckId, sourceContentIds: sources, limit: FETCH_LIMIT, includeNew: true });

  const session: ReviewCardFace[] = [];
  let appOnly = 0;
  for (const card of queue.cards) {
    const { shownSide, prompt, answer, answerText } = faces(card, mode);
    if (!reviewableAsText(prompt.side, answer.side)) {
      appOnly += 1;
      continue;
    }
    if (session.length >= (args.limit ?? DEFAULT_SESSION)) continue;
    session.push({
      id: card.id,
      stamp: cardStamp(card),
      shownSide,
      promptLabel: prompt.label,
      prompt: prompt.side.text,
      answerLabel: answer.label,
      answer: answerText,
    });
  }

  const notes = [
    appOnly ? `${appOnly} due picture or sound card${appOnly === 1 ? "" : "s"} can only be reviewed in the app.` : "",
    sources ? "This connection is limited to some folders, so only cards made from notes in them are included." : "",
  ].filter(Boolean);

  if (!session.length) {
    return ok(["No flashcards to review here right now.", ...notes].join(" "), { cards: [], appOnly });
  }

  const cards = session.map((c) => ({ cardId: c.id, stamp: c.stamp, prompt: clip(c.prompt) }));
  const list = cards.map((c, i) => `${i + 1}. cardId=${c.cardId} stamp=${c.stamp}\n${c.prompt}`).join("\n");
  return {
    ...ok(
      [
        `${session.length} card${session.length === 1 ? "" : "s"} to review. ${notes.join(" ")}`.trim(),
        "If the user is using a review card in this chat, stay out of the way. Otherwise quiz them: show ONE prompt, wait for their answer, call this tool with reveal=<cardId>, ask them to rate it, then call garden_grade_flashcard.",
        list,
      ].join("\n\n"),
      { cards, appOnly },
    ),
    _meta: { [REVIEW_META_KEY]: { cards: session, appOnly } },
  };
}

export async function gradeFlashcard(
  scope: McpScope,
  args: { cardId: string; stamp: string; rating: FlashcardRating; userSaid: string; responseTimeMs?: number },
): Promise<McpToolResult> {
  if (!userChoseRating(args.rating, args.userSaid)) {
    return refuse(
      "Not recorded: the rating must be the user's own. Ask them to answer with again, hard, good or easy (or 1-4), and send their reply as userSaid.",
      { recorded: false, reason: "not-chosen" },
    );
  }
  const expect = parseCardStamp(args.stamp);
  if (!expect) return refuse("Not recorded: that stamp is not one this garden issued. Start the review again.", { recorded: false, reason: "bad-stamp" });

  const { card, problem } = await reachableCard(scope, args.cardId);
  if (!card) return refuse(problem!, { recorded: false, reason: "unavailable" });

  const already = () =>
    ok("Not recorded again: this card has been reviewed since it was shown (a repeat, or it was reviewed elsewhere).", {
      recorded: false,
      reason: "already-graded",
    });
  if (card.reps !== expect.reps) return already();

  const mode = await reviewMode(scope.userId);
  const review = await recordScoredReview({
    ownerId: scope.userId,
    card,
    rating: args.rating,
    reviewMode: mode,
    shownSide: shownSideFor(mode, card.id, expect.reps),
    responseTimeMs: args.responseTimeMs ?? Number.NaN,
    expect,
  });
  if (!review.recorded || !review.log) return already();

  const next = dueIn(new Date(), review.log.scheduledDue);
  return ok(`Recorded ${args.rating}. This card comes back ${next}.`, { recorded: true, rating: args.rating, dueIn: next });
}
