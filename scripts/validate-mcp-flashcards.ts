/**
 * Flashcard review in chat: the rating stays the user's, answers stay out of
 * the model's context until asked for, a rating is recorded once, and the card
 * runs locked down with the handshake hosts expect.
 *
 *   pnpm mcp:flashcards:check
 *
 * Behavior against a real database: `pnpm mcp:flashcards:smoke`. The card in a
 * browser: `pnpm mcp-apps:review-smoke`.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Script } from "node:vm";
import type { JSONContent } from "@tiptap/core";
import {
  FLASHCARD_RATINGS,
  RATING_KEYS,
  cardSideText,
  cardStamp,
  dueIn,
  parseCardStamp,
  reviewableAsText,
  shownSideFor,
  userChoseRating,
} from "@/lib/domain/flashcards/chat-review";
import { REVIEW_CARD_HTML, REVIEW_CARD_TOOL_META, REVIEW_CARD_URI } from "@/lib/domain/mcp/cards/review-card";

let failures = 0;
function check(pass: boolean, label: string): void {
  if (pass) return;
  failures += 1;
  console.error(`  ✗ ${label}`);
}
const src = (rel: string) =>
  readFileSync(resolve(process.cwd(), rel), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

// ── Whose rating ────────────────────────────────────────────────────────────
for (const rating of FLASHCARD_RATINGS) {
  check(userChoseRating(rating, rating), `the word "${rating}" is the user choosing it`);
  check(userChoseRating(rating, ` ${RATING_KEYS[rating].toUpperCase()} `), `its number (${RATING_KEYS[rating]}) is too`);
  check(!userChoseRating(rating, ""), `an empty reply never records ${rating}`);
  check(!userChoseRating(rating, "Paris"), `an answer to the card is not a ${rating} rating`);
  for (const other of FLASHCARD_RATINGS.filter((r) => r !== rating)) {
    check(!userChoseRating(rating, other) && !userChoseRating(rating, RATING_KEYS[other]), `"${other}" never records ${rating}`);
  }
}

// ── A side as text ──────────────────────────────────────────────────────────
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const p = (...content: JSONContent[]): JSONContent => ({ type: "paragraph", content });
const t = (text: string, ...marks: string[]): JSONContent => ({ type: "text", text, marks: marks.map((type) => ({ type })) });

check(cardSideText(doc(p(t("habl"), t("o", "bold")))).text === "hablo", "styled runs don't split a word");
check(
  cardSideText(doc(p({ type: "wikiLink", attrs: { targetTitle: "Krebs cycle" } }, t(" "), { type: "tag", attrs: { tagName: "bio" } }, t(" "), { type: "personMention", attrs: { label: "Sam" } }))).text === "Krebs cycle #bio @Sam",
  "links, tags and mentions keep their words",
);
check(cardSideText(doc(p(t("seen "), t("secret", "privateText")))).text === "seen", "private text never reaches a chat");
check(cardSideText(doc({ type: "privateBlock", content: [p(t("secret"))] }, p(t("ok")))).text === "ok", "private blocks never reach a chat");
check(cardSideText(doc(p(t("Capital: "), t("Paris", "clozeDeletion")))).text === "Capital: [Paris]", "a revealed cloze is bracketed");
check(cardSideText(doc({ type: "bulletList", content: [{ type: "listItem", content: [p(t("a"))] }, { type: "listItem", content: [p(t("b"))] }] })).text === "• a\n• b", "lists keep their lines");

const word = cardSideText(doc(p(t("heron"))));
const picture = cardSideText(doc({ type: "image", attrs: { src: "x" } }, p(t("Identify"))));
const sound = cardSideText(doc({ type: "audioEmbed", attrs: { src: "x" } }, { type: "paragraph" }));
const drawing = cardSideText(doc({ type: "excalidrawBlock", attrs: {} }, p(t("label"))));
check(picture.hasPicture && !reviewableAsText(picture, word), "a picture prompt stays in the app");
check(reviewableAsText(word, picture), "a picture beside a written answer is fine");
check(!sound.text && !reviewableAsText(sound, word) && !reviewableAsText(word, sound), "a sound-only side stays in the app");
check(drawing.unshowable && !reviewableAsText(drawing, word) && !reviewableAsText(word, drawing), "a drawing stays in the app");
check(reviewableAsText(word, word), "a text card is reviewable");

// ── Side, version, interval ─────────────────────────────────────────────────
check(shownSideFor("front_to_back", "abc", 3) === "front" && shownSideFor("back_to_front", "abc", 3) === "back", "a fixed direction is followed");
check(shownSideFor("random", "abc", 3) === shownSideFor("random", "abc", 3), "random is the same draw when asked again");
check(new Set([0, 1].map((reps) => shownSideFor("random", "abc", reps))).size === 2, "random does use both sides");
const at = new Date("2026-12-30T10:00:00.123Z");
check(parseCardStamp(cardStamp({ reps: 4, lastReviewedAt: at }))?.lastReviewedAt?.getTime() === at.getTime(), "a stamp round-trips");
check(parseCardStamp(cardStamp({ reps: 0, lastReviewedAt: null }))?.lastReviewedAt === null, "a new card's stamp has no review time");
check(parseCardStamp("4") === null && parseCardStamp("a-b") === null, "a made-up stamp is refused");
check(dueIn(at, new Date(at.getTime() + 600_000)) === "in 10 minutes" && dueIn(at, new Date(at.getTime() + 86_400_000)) === "in 1 day", "intervals read plainly");

// ── The card ────────────────────────────────────────────────────────────────
const script = /<script>([\s\S]*?)<\/script>/.exec(REVIEW_CARD_HTML)?.[1] ?? "";
let compiles = script.length > 500;
try {
  new Script(script);
} catch {
  compiles = false;
}
check(compiles, "the card's script is valid JavaScript");
for (const banned of ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function", "XMLHttpRequest", "fetch(", "WebSocket", "sendBeacon", "localStorage", "document.cookie"]) {
  check(!script.includes(banned), `the card never uses ${banned}`);
}
check(!/https?:\/\//i.test(REVIEW_CARD_HTML), "the card names no external URL");
check(!/<script[^>]*\ssrc=|<link\b|<iframe\b|<img\b|<form\b/i.test(REVIEW_CARD_HTML), "the card loads nothing");
check(/event\.source\s*!==\s*window\.parent/.test(script), "every host message is checked against window.parent");
const init = /request\("ui\/initialize",\s*\{([\s\S]*?)\}\s*\)/.exec(script)?.[1] ?? "";
check(/\bappInfo\s*:\s*\{[^}]*\bname\s*:[^}]*\bversion\s*:/.test(init) && /\bappCapabilities\s*:/.test(init) && /\bprotocolVersion\s*:/.test(init), "the handshake sends appInfo, appCapabilities and protocolVersion");
check(/userSaid:\s*rating/.test(script), "the card sends the button pressed as the user's words");
check(/sc\.recorded\s*===\s*true/.test(script), "the card counts only an explicit recorded: true");
check(/event\.repeat/.test(script), "a held key doesn't rate card after card");
check(/^ui:\/\/garden\/[a-z-]+\.v\d+\.html$/.test(REVIEW_CARD_URI) && REVIEW_CARD_TOOL_META.ui.resourceUri === REVIEW_CARD_URI, "the card's URI is versioned and the tool points at it");

// ── The server ──────────────────────────────────────────────────────────────
const tools = src("lib/domain/mcp/tools/flashcards.ts");
check(/const cards = session\.map\(\(c\) => \(\{ cardId: c\.id, stamp: c\.stamp, prompt: clip\(c\.prompt\) \}\)\);/.test(tools), "what the model reads of a session holds no answer");
const grade = tools.slice(tools.indexOf("export async function gradeFlashcard"));
check(grade.indexOf("userChoseRating(") > 0 && grade.indexOf("userChoseRating(") < grade.indexOf("recordScoredReview("), "the rating is judged before anything is written");
check(/\bexpect,/.test(grade), "a chat rating is recorded only for the version that was shown");
check(/sourceContentId: \{ in: sources \}/.test(tools) && /sourceContentIds: sources/.test(tools), "a folder-limited token is limited for one card and for the queue");
const service = src("lib/domain/flashcards/review-service.ts");
const write = service.indexOf("tx.flashcard.updateMany");
check(write > 0 && write < service.indexOf("tx.flashcardReviewAttempt.create"), "the versioned card write comes before the attempt row");
check(/if \(count === 0\) return \{ recorded: false/.test(service), "a moved-on card records nothing");
for (const route of ["app/api/flashcards/review/route.ts", "app/api/flashcards/queue/route.ts"]) {
  check(/flashcards\/review-service/.test(src(route)) && !/scheduleReview\(/.test(src(route)), `${route} uses the same engine as chat`);
}

if (failures > 0) {
  console.error(`\nmcp:flashcards:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("mcp:flashcards:check — the rating stays the user's, answers stay withheld, one rating records once, the card runs locked down");
