/**
 * Reviewing flashcards in an AI chat: what a card looks like as text, which
 * side is shown, and whose rating counts.
 *
 * Pure: no server imports, so `pnpm mcp:flashcards:check` can load it.
 */

import type { JSONContent } from "@tiptap/core";
import { stripPrivateContent } from "@/lib/domain/content/private-content";
import type { FlashcardRating, FlashcardSettingsReviewMode, FlashcardShownSide } from "./types";

// ── Whose rating is it? ─────────────────────────────────────────────────────

export const FLASHCARD_RATINGS: readonly FlashcardRating[] = ["again", "hard", "good", "easy"];

/** The app's keyboard numbers, which people also say in chat. */
export const RATING_KEYS: Readonly<Record<FlashcardRating, string>> = { again: "1", hard: "2", good: "3", easy: "4" };

/**
 * Did the USER choose this rating? The assistant sends the rating and the
 * user's own words; a rating that fails here is not recorded.
 *
 * TODO(owner): decide how strict this is. Right now it is the strictest form:
 * the reply must be exactly the rating word or its number ("good" or "3").
 * The review card's buttons always pass, so this only governs typed replies.
 */
export function userChoseRating(rating: FlashcardRating, userSaid: string): boolean {
  const said = userSaid.trim().toLowerCase();
  return said === rating || said === RATING_KEYS[rating];
}

// ── A card side as text ─────────────────────────────────────────────────────

export interface CardSideText {
  /** What a chat can show. Empty when the side is only a picture or a sound. */
  text: string;
  hasPicture: boolean;
  /** Holds something text cannot stand in for (a drawing, a diagram). */
  unshowable: boolean;
}

/** Leaf nodes that are fine to show as nothing. */
const EMPTY_OK = new Set(["doc", "paragraph", "heading", "codeBlock", "blockquote", "horizontalRule", "tableCell", "tableHeader", "listItem", "taskItem", "audioEmbed"]);
const LINE_BLOCKS = new Set(["paragraph", "heading", "codeBlock", "tableRow", "horizontalRule"]);

/**
 * Not the search extractor (it puts a space between styled runs, which splits
 * words: habl**o** → "habl o") and not the plain-text exporter (it drops the
 * links, tags and mentions whose text lives in attributes).
 */
export function cardSideText(doc: JSONContent): CardSideText {
  let hasPicture = false;
  let unshowable = false;

  const walk = (node: JSONContent): string => {
    const attrs = (node.attrs ?? {}) as Record<string, unknown>;
    const str = (v: unknown): string => (typeof v === "string" ? v : "");

    if (typeof node.text === "string") {
      // A cloze answer keeps its mark on the back: bracket it like the "[...]" it fills.
      return node.marks?.some((m) => m.type === "clozeDeletion") ? `[${node.text}]` : node.text;
    }
    switch (node.type) {
      case "hardBreak":
        return "\n";
      case "wikiLink":
        return str(attrs.displayText) || str(attrs.targetTitle);
      case "tag":
        return attrs.tagName ? `#${str(attrs.tagName)}` : "";
      case "personMention":
        return attrs.label ? `@${str(attrs.label)}` : "";
      case "inlineTimestamp":
        return str(attrs.isoDate);
      case "image":
        hasPicture = true;
        return "";
    }

    const header = str(attrs.headerText).trim();
    const children = node.content ?? [];
    if (!children.length && !header && !EMPTY_OK.has(node.type ?? "")) unshowable = true;

    const cells = node.type === "tableRow";
    let inner = children.map(walk).map((t) => (cells ? t.trim() : t)).join(cells ? " | " : "");
    if (header) inner = `${header}\n${inner}`;
    if (node.type === "listItem" || node.type === "taskItem") return `• ${inner}`;
    return LINE_BLOCKS.has(node.type ?? "") ? `${inner}\n` : inner;
  };

  const text = walk(stripPrivateContent(doc))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, hasPicture, unshowable };
}

/**
 * Can this card be reviewed as text? A picture on the prompt side is the
 * question itself, so it can't. A picture beside a written answer can.
 */
export function reviewableAsText(prompt: CardSideText, answer: CardSideText): boolean {
  return !!prompt.text && !!answer.text && !prompt.hasPicture && !prompt.unshowable && !answer.unshowable;
}

// ── Which side, and which version ───────────────────────────────────────────

/**
 * The side shown first, from the user's "review direction" setting. "random"
 * is decided by the card and its review count, so showing the answer later
 * lands on the other side of the SAME draw, with nothing to remember.
 */
export function shownSideFor(mode: FlashcardSettingsReviewMode, cardId: string, reps: number): FlashcardShownSide {
  if (mode === "back_to_front") return "back";
  if (mode !== "random") return "front";
  let sum = reps;
  for (let i = 0; i < cardId.length; i += 1) sum += cardId.charCodeAt(i);
  return sum % 2 === 0 ? "front" : "back";
}

/** The card as it was when shown. A rating carries it back (see `recordScoredReview`). */
export function cardStamp(card: { reps: number; lastReviewedAt: Date | null }): string {
  return `${card.reps}-${card.lastReviewedAt ? card.lastReviewedAt.getTime() : 0}`;
}

export function parseCardStamp(stamp: string): { reps: number; lastReviewedAt: Date | null } | null {
  const m = /^(\d{1,9})-(\d{1,15})$/.exec(stamp.trim());
  if (!m) return null;
  const at = Number(m[2]);
  return { reps: Number(m[1]), lastReviewedAt: at ? new Date(at) : null };
}

/** "in 10 minutes", "in 4 days": how long until the card comes back. */
export function dueIn(from: Date, due: Date): string {
  const minutes = Math.max(1, Math.round((due.getTime() - from.getTime()) / 60_000));
  const say = (n: number, unit: string) => `in ${n} ${unit}${n === 1 ? "" : "s"}`;
  if (minutes < 60) return say(minutes, "minute");
  if (minutes < 60 * 24) return say(Math.round(minutes / 60), "hour");
  const days = Math.round(minutes / (60 * 24));
  return days < 60 ? say(days, "day") : say(Math.round(days / 30), "month");
}
