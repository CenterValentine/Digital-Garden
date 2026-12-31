/**
 * flashcards:tools:check — the rules behind the flashcard MCP tools (#413,
 * #414), with no database: local-day boundaries, review totals, and what a
 * move may and may not do.
 */
import {
  localDateOf,
  localMidnightUtc,
  resolveInterval,
  tallyReviews,
  type AttemptGroup,
} from "@/lib/domain/flashcards/review-stats-pure";
import { sideText, textReplaceRefusal } from "@/lib/domain/flashcards/card-edit-pure";
import { planOrganize, type CardRow, type DeckRow } from "@/lib/domain/flashcards/organize-pure";

let failures = 0;
let total = 0;
function check(ok: boolean, name: string, detail?: unknown) {
  total++;
  if (ok) return;
  failures++;
  console.error(`✗ ${name}${detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
}

// ── days in a time zone ───────────────────────────────────────────────
const at = (date: string, zone: string) => localMidnightUtc(date, zone).toISOString();
check(at("2026-12-30", "America/Denver") === "2026-12-30T07:00:00.000Z", "winter midnight in Denver");
check(at("2026-07-01", "America/Denver") === "2026-07-01T06:00:00.000Z", "summer midnight in Denver");
check(at("2026-07-01", "Asia/Kolkata") === "2026-06-30T18:30:00.000Z", "a half-hour zone");
check(at("2026-09-06", "America/Santiago") === "2026-09-06T04:00:00.000Z", "a midnight the clock skips is the first instant after it", at("2026-09-06", "America/Santiago"));
check(localDateOf(new Date("2026-12-31T06:59:59Z"), "America/Denver") === "2026-12-30", "23:59 local is still that day");
check(localDateOf(new Date("2026-12-31T07:00:00Z"), "America/Denver") === "2026-12-31", "local midnight starts the next day");

const span = (from: string, zone: string) => {
  const i = resolveInterval({ from, to: from }, zone, new Date());
  return (i.end!.getTime() - i.start!.getTime()) / 3_600_000;
};
check(span("2026-03-08", "America/Denver") === 23, "the spring change day is 23 hours", span("2026-03-08", "America/Denver"));
check(span("2026-11-01", "America/Denver") === 25, "the autumn change day is 25 hours");

const now = new Date("2026-12-31T02:00:00Z"); // still the 30th in Denver
const today = resolveInterval({}, "America/Denver", now);
check(today.fromDate === "2026-12-30" && today.toDate === "2026-12-30", "no dates = today where the user is", today);
check(resolveInterval({ from: "2026-12-01" }, "America/Denver", now).toDate === "2026-12-30", "from alone runs to today");
check(resolveInterval({ to: "2026-12-01" }, "America/Denver", now).fromDate === "2026-12-01", "to alone is that one day");
check(Boolean(resolveInterval({ from: "2026-02-30" }, "UTC", now).error), "a date that doesn't exist is refused");
check(Boolean(resolveInterval({ from: "2026-12-02", to: "2026-12-01" }, "UTC", now).error), "from after to is refused");
check(Boolean(resolveInterval({ from: "2024-01-01", to: "2026-01-01" }, "UTC", now).error), "more than a year is refused");

// ── totals ────────────────────────────────────────────────────────────
const group = (flashcardId: string, rating: AttemptGroup["rating"], events = 1): AttemptGroup => ({
  flashcardId,
  rating,
  events,
  lastAt: new Date(`2026-12-30T1${flashcardId.length}:00:00Z`),
});
const twenty = Array.from({ length: 20 }, (_, i) => group(`c${i}`, "good"));
const deckA = new Map(twenty.map((g) => [g.flashcardId, "A"]));
check(tallyReviews(twenty, deckA).uniqueCards === 20, "twenty cards reviewed once each are twenty");
const repeated = tallyReviews([group("c0", "again", 15), group("c0", "good", 5)], deckA);
check(repeated.events === 20 && repeated.uniqueCards === 1, "twenty reviews of one card are one card", repeated);
check(repeated.byRating.again === 15 && repeated.byRating.good === 5, "ratings are split");
check(repeated.byDeck.length === 1 && repeated.byDeck[0].uniqueCards === 1, "a card counts once in its deck");
const empty = tallyReviews([], new Map());
check(empty.events === 0 && empty.uniqueCards === 0 && empty.lastReviewedAt === null, "nothing reviewed is a real zero");

// ── moves ─────────────────────────────────────────────────────────────
const deck = (id: string, path: string, parentDeckId: string | null = null, deleted = false): DeckRow => ({
  id,
  parentDeckId,
  name: path.split("/").at(-1)!,
  slug: path.split("/").at(-1)!,
  path,
  deletedAt: deleted ? new Date() : null,
});
const decks = [
  deck("es", "spanish"),
  deck("verbs", "spanish/verbs", "es"),
  deck("irr", "spanish/verbs/irregular", "verbs"),
  deck("fr", "french"),
  deck("frverbs", "french/verbs", "fr"),
  deck("gone", "french/old", "fr", true),
];
const cards: CardRow[] = [
  { id: "1", deckId: "verbs" },
  { id: "2", deckId: "irr" },
  { id: "3", deckId: "fr" },
];
const plan = (request: Parameters<typeof planOrganize>[0]) => planOrganize(request, decks, cards);

const cardMove = plan({ cardIds: ["1", "2", "3"], to: "fr" });
check(!cardMove.refusal && cardMove.moves.length === 2 && cardMove.alreadyThere.length === 1, "cards move from several decks; one already there stays", cardMove);
check(cardMove.moves[1].fromPath === "spanish/verbs/irregular" && cardMove.moves[1].toPath === "french", "the plan says from and to");
check(Boolean(plan({ cardIds: ["1", "nope"], to: "fr" }).refusal), "one unknown card refuses the whole batch");
check(Boolean(plan({ cardIds: ["1"], to: "root" }).refusal), "a card can't sit at the top level");
check(Boolean(plan({ cardIds: ["1"], to: "gone" }).refusal), "a deleted deck is not a destination");
check(Boolean(plan({ cardIds: ["1"], deckIds: ["es"], to: "fr" }).refusal), "cards and decks don't share a call");

const reparent = plan({ deckIds: ["verbs"], to: "root" });
check(!reparent.refusal && reparent.moves[0].toPath === "verbs", "a subdeck moves to the top level", reparent);
check(Boolean(plan({ deckIds: ["es"], to: "irr" }).refusal), "a deck can't go inside its own subdeck");
check(Boolean(plan({ deckIds: ["es"], to: "es" }).refusal), "or inside itself");
check(Boolean(plan({ deckIds: ["es", "verbs"], to: "fr" }).refusal), "a deck and its subdeck can't both be named");
check(Boolean(plan({ deckIds: ["verbs"], to: "fr" }).refusal), "a same-named deck at the destination refuses; nothing is merged");
const deletedName = planOrganize({ deckIds: ["old2"], to: "fr" }, [...decks, deck("old2", "old")], cards);
check(Boolean(deletedName.refusal), "a deleted deck still holds its name", deletedName);

check(Boolean(plan({ deckIds: ["verbs", "frverbs"], to: "root" }).refusal), "two same-named decks can't land in one place together");
const created = plan({ cardIds: ["1"], to: "fr", newDeckName: "Past Tense" });
check(!created.refusal && created.createDeck?.path === "french/past-tense" && created.moves[0].toPath === "french/past-tense", "a new deck is created only when named", created);
check(Boolean(plan({ cardIds: ["1"], to: "fr", newDeckName: "Verbs" }).refusal), "a new deck never reuses an existing one");
const retried = plan({ cardIds: ["3"], to: "root", newDeckName: "French" });
check(!retried.refusal && retried.moves.length === 0 && retried.alreadyThere.length === 1, "repeating a create-and-move that worked changes nothing", retried);

const undo = plan({ cardIds: ["1", "3"], to: "es", onlyIfIn: "fr" });
check(undo.moves.length === 1 && undo.moves[0].id === "3" && undo.skipped[0] === "1", "undo leaves what has moved since", undo);

check(cardMove.fingerprint === plan({ cardIds: ["3", "2", "1"], to: "fr" }).fingerprint, "the fingerprint ignores order");
const moved = planOrganize({ cardIds: ["1", "2", "3"], to: "fr" }, decks, [{ id: "1", deckId: "es" }, cards[1], cards[2]]);
check(moved.fingerprint !== cardMove.fingerprint, "and changes when a card has moved since the plan");

// ── what plain text may overwrite ─────────────────────────────────────
const side = (...content: unknown[]) => ({ type: "doc", content });
const para = (...content: unknown[]) => ({ type: "paragraph", content });
const word = (text: string, marks?: Array<{ type: string }>) => ({ type: "text", text, ...(marks ? { marks } : {}) });
check(textReplaceRefusal(side(para(word("hola"), { type: "hardBreak" }, word("!", [{ type: "bold" }])))) === null, "a text side can be replaced");
check(textReplaceRefusal(side(para(word("x")), { type: "image", attrs: { src: "a.png" } })) !== null, "an image side can't");
check(textReplaceRefusal(side({ type: "bulletList", content: [] })) !== null, "nor a list");
check(/private/.test(textReplaceRefusal(side(para(word("a"), word("secret", [{ type: "privateText" }])))) ?? ""), "nor one with a private passage");

check(sideText(side(para(word("a\nb")), para(word("c"), { type: "hardBreak" }, word("d")))) === "a\nb\nc\nd", "a side's text keeps its line breaks");

console.log(failures ? `flashcards:tools:check — ${failures} of ${total} failed` : `flashcards:tools:check passed (${total} checks)`);
process.exit(failures ? 1 : 0);
