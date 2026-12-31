/**
 * Flashcard review in chat against a real database: what a session shows, that
 * a rating records exactly once (repeats and races included), and that a
 * folder-limited connection reaches nothing outside its folders.
 *
 * DB-backed (local Docker Postgres only). Uses a throwaway user, removed
 * afterwards.
 *
 *   pnpm mcp:flashcards:smoke
 */
import { prisma } from "@/lib/database/client";
import { createTextTiptapDoc, createImageFrontDoc } from "@/lib/domain/flashcards/content";
import type { McpScope } from "@/lib/domain/mcp/jurisdiction";
import { gradeFlashcard, reviewFlashcards } from "@/lib/domain/mcp/tools/flashcards";
import { loadReviewQueue, recordScoredReview } from "@/lib/domain/flashcards/review-service";

let failures = 0;
function check(pass: boolean, label: string): void {
  console.log(`  ${pass ? "✓" : "✗"} ${label}`);
  if (!pass) failures += 1;
}
const sc = (r: { structuredContent?: Record<string, unknown> }) => r.structuredContent ?? {};
type SessionCard = { cardId: string; stamp: string; prompt: string };

async function main() {
  const host = new URL(process.env.DATABASE_URL ?? "").hostname;
  if (!["localhost", "127.0.0.1", "::1", "postgres"].includes(host)) {
    throw new Error(`refusing to create a throwaway user on ${host}; this smoke writes only to a local database`);
  }

  const stamp = Date.now();
  const user = await prisma.user.create({
    data: { username: `flashcards_smoke_${stamp}`, email: `flashcards-smoke-${stamp}@test.local`, role: "member" },
  });
  const scope = { userId: user.id, wholeGarden: true, subtreeIds: async () => null } as unknown as McpScope;
  const limited = { userId: user.id, wholeGarden: false, subtreeIds: async () => new Set<string>() } as unknown as McpScope;
  const attempts = () => prisma.flashcardReviewAttempt.count({ where: { ownerId: user.id } });

  try {
    const deck = await prisma.flashcardDeck.create({
      data: { ownerId: user.id, name: "Capitals", slug: "capitals", path: "geo/capitals" },
    });
    const card = (front: unknown, back: string, extra: Record<string, unknown> = {}) =>
      prisma.flashcard.create({
        data: { ownerId: user.id, deckId: deck.id, frontContent: front as object, backContent: createTextTiptapDoc(back) as object, ...extra },
      });
    await card(createTextTiptapDoc("Capital of France?"), "ANSWER-PARIS");
    await card(createTextTiptapDoc("Capital of Peru?"), "ANSWER-LIMA");
    await card(createImageFrontDoc("https://example.invalid/x.png", null, "Which city?"), "ANSWER-ROME");
    await card(createTextTiptapDoc("Held?"), "ANSWER-HELD", { state: "suspended" });

    console.log("\nA session");
    const session = await reviewFlashcards(scope, { deck: "Capitals" });
    const cards = sc(session).cards as SessionCard[];
    const modelSees = JSON.stringify([session.content, session.structuredContent]);
    check(cards.length === 2, `the two text cards are in the session (got ${cards.length})`);
    check(sc(session).appOnly === 1, "the picture card is counted as app-only");
    check(!modelSees.includes("ANSWER-"), "nothing the model reads holds an answer");
    check(JSON.stringify(session._meta).includes("ANSWER-PARIS"), "the card gets the answers");
    const [first, second] = cards;
    const revealed = await reviewFlashcards(scope, { reveal: first.cardId });
    check(String(sc(revealed).answer).startsWith("ANSWER-"), "reveal returns that card's answer");
    const unknown = await reviewFlashcards(scope, { deck: "nope" });
    check(unknown.isError === true && /geo\/capitals/.test(JSON.stringify(unknown.content)), "an unknown deck lists the decks there are");

    console.log("\nRatings");
    const guessed = await gradeFlashcard(scope, { ...first, rating: "good", userSaid: "I think it's Paris" });
    check(sc(guessed).recorded === false && (await attempts()) === 0, "a rating the user didn't choose writes nothing");
    const graded = await gradeFlashcard(scope, { ...first, rating: "good", userSaid: "good" });
    check(sc(graded).recorded === true && (await attempts()) === 1, "the user's rating is recorded once");
    const again = await gradeFlashcard(scope, { ...first, rating: "good", userSaid: "good" });
    check(sc(again).reason === "already-graded" && (await attempts()) === 1, "a repeat (lost reply, double tap) records nothing");
    const raced = await Promise.all([1, 2, 3].map(() => gradeFlashcard(scope, { ...second, rating: "easy", userSaid: "4" })));
    check(raced.filter((r) => sc(r).recorded === true).length === 1 && (await attempts()) === 2, "three simultaneous ratings record one");
    const row = await prisma.flashcard.findUniqueOrThrow({ where: { id: second.cardId } });
    check(row.reps === 1 && row.due > new Date(), "the card is rescheduled one step");

    console.log("\nA review time stored in microseconds (the column allows it)");
    await prisma.$executeRaw`UPDATE "Flashcard" SET "lastReviewedAt" = '2026-01-01 10:00:00.123456+00', "due" = now() - interval '1 day' WHERE "id" = ${first.cardId}::uuid`;
    const fresh = (sc(await reviewFlashcards(scope, {})).cards as SessionCard[]).find((c) => c.cardId === first.cardId);
    const late = fresh ? await gradeFlashcard(scope, { ...fresh, rating: "hard", userSaid: "hard" }) : null;
    check(!!late && sc(late).recorded === true && (await attempts()) === 3, "it can still be rated");

    console.log("\nThe app's own path (no version to match)");
    await prisma.flashcard.update({ where: { id: first.cardId }, data: { due: new Date(Date.now() - 1000) } });
    const queue = await loadReviewQueue({ ownerId: user.id, deckId: deck.id, limit: 20, includeNew: true });
    const due = queue.cards.find((c) => c.id === first.cardId)!;
    const app = await recordScoredReview({ ownerId: user.id, card: due, rating: "good", reviewMode: "front_to_back", shownSide: "front", responseTimeMs: 900 });
    check(queue.deckFound && app.recorded && app.card?.reps === due.reps + 1 && (await attempts()) === 4, "a queued card is scored as before");

    console.log("\nA folder-limited connection");
    const nothing = await reviewFlashcards(limited, {});
    check((sc(nothing).cards as unknown[]).length === 0, "sees no card made outside its folders");
    const reached = await gradeFlashcard(limited, { ...first, rating: "good", userSaid: "good" });
    check(sc(reached).reason === "unavailable" && (await attempts()) === 4, "and cannot rate one");
  } finally {
    await prisma.flashcardReviewAttempt.deleteMany({ where: { ownerId: user.id } });
    await prisma.flashcard.deleteMany({ where: { ownerId: user.id } });
    await prisma.flashcardDeck.deleteMany({ where: { ownerId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }

  console.log(`\nmcp:flashcards:smoke: ${failures === 0 ? "PASS" : `FAIL (${failures})`}`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
