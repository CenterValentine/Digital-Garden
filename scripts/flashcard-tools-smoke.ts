/**
 * flashcards:tools:smoke — the flashcard MCP tools against a real local
 * Postgres: review totals, then plan → apply → undo for cards and decks, and
 * what is refused. It makes its own user and removes it.
 *
 * Run: pnpm flashcards:tools:smoke   (local database only)
 */
import { prisma } from "@/lib/database/client";
import { withTrace } from "@/lib/core/logger";
import type { McpPrincipal } from "@/lib/domain/mcp/auth";
import { McpScope } from "@/lib/domain/mcp/jurisdiction";
import {
  flashcardDecksForAi,
  organizeFlashcardsForAi,
  reviewStatsForAi,
} from "@/lib/domain/mcp/tools/flashcard-library";
import {
  createFlashcardsForAi,
  deleteFlashcardForAi,
  editFlashcardForAi,
} from "@/lib/domain/mcp/tools/flashcard-cards";

if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) {
  console.error("flashcards:tools:smoke runs only against a local database");
  process.exit(1);
}

let failures = 0;
function check(ok: boolean, name: string, detail?: unknown) {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
}

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- smoke script reads loose tool results

async function main() {
  const user = await prisma.user.create({ data: { email: `flashcard-smoke-${Date.now()}@example.test`, username: `fcsmoke${Date.now()}` } as never });
  const ownerId = user.id;
  const principal = (rootIds: string[] = []) => ({ userId: ownerId, origin: "http://localhost:3015", token: { id: "00000000-0000-4000-8000-000000000001", name: "Smoke", rootIds, capabilities: [] } }) as unknown as McpPrincipal;
  const run = async (fn: any, args: Any, roots: string[] = []): Promise<Any> => { // eslint-disable-line @typescript-eslint/no-explicit-any -- smoke script
    const p = principal(roots);
    const scope = new McpScope(p);
    const reads = fn === reviewStatsForAi || fn === flashcardDecksForAi;
    const r = reads ? await fn(scope, args) : await fn(scope, p, args);
    return { ...(r.structuredContent ?? {}), isError: Boolean(r.isError), text: r.content[0].text as string };
  };

  const deck = async (name: string, path: string, parentDeckId: string | null = null) =>
    (await prisma.flashcardDeck.create({ data: { ownerId, name, slug: path.split("/").at(-1)!, path, parentDeckId } })).id;
  const doc = (text: string, secret?: string) => ({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }, ...(secret ? [{ type: "text", text: secret, marks: [{ type: "privateText" }] }] : [])] }],
  });
  const card = async (deckId: string, front: string, secret?: string) =>
    (await prisma.flashcard.create({ data: { ownerId, deckId, frontContent: doc(front, secret), backContent: doc("answer"), reps: 7, stability: 3.5 } })).id;

  try {
    const spanish = await deck("Spanish", "spanish");
    const verbs = await deck("Verbs", "spanish/verbs", spanish);
    const irregular = await deck("Irregular", "spanish/verbs/irregular", verbs);
    const french = await deck("French", "french");
    const c1 = await card(verbs, "hablar", "HIDDEN");
    const c2 = await card(irregular, "ser");
    const attempt = (flashcardId: string, rating: "again" | "good" | null, createdAt: string) =>
      prisma.flashcardReviewAttempt.create({ data: { flashcardId, ownerId, rating, outcome: "review", reviewMode: "front_to_back", shownSide: "front", createdAt: new Date(createdAt) } });
    await attempt(c1, "again", "2026-12-30T08:00:00Z");
    await attempt(c1, "good", "2026-12-30T09:00:00Z");
    await attempt(c2, "good", "2026-12-31T06:59:00Z"); // 23:59 on the 30th in Denver
    await attempt(c2, "good", "2026-12-31T07:00:00Z"); // the 31st
    await attempt(c2, null, "2026-12-30T10:00:00Z"); // a skim, not a review

    const day = { timezone: "America/Denver", from: "2026-12-30", to: "2026-12-30" };
    const stats = await run(reviewStatsForAi, day);
    check(stats.events === 3 && stats.uniqueCards === 2, "3 graded, 2 different cards, on the local day", stats.text);
    check(stats.byRating?.again === 1 && stats.byRating?.good === 2, "by rating", stats.byRating);
    check((await run(reviewStatsForAi, { ...day, deckId: spanish })).uniqueCards === 2, "a deck counts its subdecks");
    check((await run(reviewStatsForAi, { ...day, deckId: spanish, includeSubdecks: false })).events === 0, "or only itself");
    const other = await run(reviewStatsForAi, { ...day, deckId: french });
    check(!other.isError && other.events === 0, "another deck is a real zero", other.text);
    check((await run(reviewStatsForAi, { ...day, deckId: "00000000-0000-4000-8000-00000000dead" })).isError, "an unknown deck is an error, not zero");
    check((await run(reviewStatsForAi, { timezone: "Mars/Base" })).isError, "so is an unknown time zone");
    check((await run(reviewStatsForAi, day, [spanish])).isError, "a folder-limited connection reads nothing");

    const list = await run(flashcardDecksForAi, { deckId: spanish, includeSubdecks: true });
    check(list.total === 2 && !list.text.includes("HIDDEN"), "cards list, private text left out", list.text);

    const before = await prisma.flashcard.findUniqueOrThrow({ where: { id: c1 } });
    const ask = { userRequest: "smoke test", cardIds: [c1, c2], to: french };
    const plan = await run(organizeFlashcardsForAi, ask);
    check(plan.status === "planned" && plan.moves.length === 2, "a plan lists both moves", plan.text);
    check((await prisma.flashcard.count({ where: { ownerId, deckId: french } })) === 0, "planning moves nothing");
    const bad = await run(organizeFlashcardsForAi, { ...ask, mode: "apply", fingerprint: "0000" });
    check(bad.status === "stale" && bad.isError && (await prisma.flashcard.count({ where: { ownerId, deckId: french } })) === 0, "a stale fingerprint moves nothing", bad.text);
    const applied = await run(organizeFlashcardsForAi, { ...ask, mode: "apply", fingerprint: plan.fingerprint });
    check(applied.status === "moved" && (await prisma.flashcard.count({ where: { ownerId, deckId: french } })) === 2, "apply moves both", applied.text);
    const after = await prisma.flashcard.findUniqueOrThrow({ where: { id: c1 } });
    check(after.reps === before.reps && after.stability === before.stability && after.due.getTime() === before.due.getTime(), "scheduling is untouched");
    check((await prisma.flashcardReviewAttempt.count({ where: { ownerId } })) === 5, "no review is recorded by a move");
    check((await run(organizeFlashcardsForAi, { ...ask, mode: "apply", fingerprint: plan.fingerprint })).status === "unchanged", "repeating the apply changes nothing");

    for (const u of applied.undo) {
      const p = await run(organizeFlashcardsForAi, { userRequest: "undo", ...u });
      await run(organizeFlashcardsForAi, { userRequest: "undo", ...u, mode: "apply", fingerprint: p.fingerprint });
    }
    const home = await prisma.flashcard.findMany({ where: { ownerId }, select: { id: true, deckId: true } });
    check(home.find((c) => c.id === c1)?.deckId === verbs && home.find((c) => c.id === c2)?.deckId === irregular, "undo puts each card back");

    const move = { userRequest: "smoke test", deckIds: [verbs], to: french };
    const deckPlan = await run(organizeFlashcardsForAi, move);
    const deckMoved = await run(organizeFlashcardsForAi, { ...move, mode: "apply", fingerprint: deckPlan.fingerprint });
    const paths = async () => (await prisma.flashcardDeck.findMany({ where: { ownerId }, orderBy: { path: "asc" }, select: { path: true } })).map((d) => d.path).join(",");
    check(deckMoved.status === "moved" && (await paths()) === "french,french/verbs,french/verbs/irregular,spanish", "a deck moves with its subdecks", await paths());
    for (const u of deckMoved.undo) {
      const p = await run(organizeFlashcardsForAi, { userRequest: "undo", ...u });
      await run(organizeFlashcardsForAi, { userRequest: "undo", ...u, mode: "apply", fingerprint: p.fingerprint });
    }
    check((await paths()) === "french,spanish,spanish/verbs,spanish/verbs/irregular", "and back", await paths());

    const fresh = { userRequest: "smoke test", cardIds: [c1], to: french, newDeckName: "Past Tense" };
    const freshPlan = await run(organizeFlashcardsForAi, fresh);
    const freshDone = await run(organizeFlashcardsForAi, { ...fresh, mode: "apply", fingerprint: freshPlan.fingerprint });
    check(freshDone.status === "moved" && (await paths()).includes("french/past-tense"), "a named new deck is created and filled", freshDone.text);
    check((await run(organizeFlashcardsForAi, { ...fresh, mode: "apply", fingerprint: freshPlan.fingerprint })).status === "unchanged", "and a repeat creates no second one");

    // ── create, edit, delete ──
    const cardAsk = { userRequest: "make two French cards" };
    const two = { ...cardAsk, deckId: french, cards: [{ front: "chien", back: "dog" }, { front: "chat", back: "cat" }] };
    const made = await run(createFlashcardsForAi, two);
    check(made.cardIds?.length === 2 && made.skipped === 0, "two cards go into a deck", made.text);
    const again = await run(createFlashcardsForAi, two);
    check(again.cardIds?.length === 0 && again.skipped === 2, "and a repeat adds neither twice", again.text);
    check((await run(createFlashcardsForAi, { ...two, cards: [{ front: "x", back: " " }] })).isError, "a blank side creates nothing");
    check((await run(createFlashcardsForAi, two, [spanish])).isError, "a folder-limited connection creates nothing");

    const lines = { ...cardAsk, deckId: french, cards: [{ front: "one", back: "first\nsecond" }] };
    const multi = await run(createFlashcardsForAi, lines);
    check((await run(flashcardDecksForAi, { cardId: multi.cardIds[0] })).back === "first\nsecond", "line breaks survive a full read");
    check((await run(createFlashcardsForAi, lines)).skipped === 1, "and a repeat of a multi-line card is still seen");

    const id = made.cardIds[0] as string;
    const edited = await run(editFlashcardForAi, { ...cardAsk, cardId: id, back: "hound" });
    check(edited.before?.back === "dog" && edited.before?.front === undefined, "an edit changes only what it was given", edited.text);
    const full = await run(flashcardDecksForAi, { cardId: id });
    check(full.front === "chien" && full.back === "hound", "one card reads in full", full.text);
    check((await run(editFlashcardForAi, { ...cardAsk, cardId: c1, front: "overwrite" })).isError, "a private passage is never overwritten");

    check((await run(deleteFlashcardForAi, { ...cardAsk, cardId: id })).status === "deleted", "a card is deleted");
    check((await run(flashcardDecksForAi, { cardId: id })).isError, "and no longer read");
    check((await run(deleteFlashcardForAi, { ...cardAsk, cardId: id, restore: true })).status === "restored", "and restored");
  } finally {
    await prisma.flashcard.deleteMany({ where: { ownerId } });
    await prisma.flashcardDeck.deleteMany({ where: { ownerId } });
    await prisma.user.delete({ where: { id: ownerId } });
  }
}

Promise.resolve(withTrace("flashcard-tools-smoke", main))
  .catch((error) => { failures++; console.error(error); })
  .finally(() => {
    console.log(failures ? `flashcards:tools:smoke — ${failures} failed` : "flashcards:tools:smoke passed");
    void prisma.$disconnect().finally(() => process.exit(failures ? 1 : 0));
  });
