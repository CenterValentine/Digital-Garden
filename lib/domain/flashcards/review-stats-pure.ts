/**
 * Review metrics (#413), the pure half: calendar days in a named time zone,
 * and the totals over graded review attempts. No Prisma, no server imports.
 *
 * A "review" is one committed attempt with a rating. Reference skims and
 * legacy binary reviews have no rating and are never counted.
 */

export const RATINGS = ["again", "hard", "good", "easy"] as const;
export type Rating = (typeof RATINGS)[number];

/** The longest interval one request may cover. */
export const MAX_INTERVAL_DAYS = 366;

const DAY_MS = 86_400_000;

export function isTimeZone(timeZone: string): boolean {
  if (!timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The wall-clock reading in `timeZone` at `at`, expressed as if it were UTC. */
function wallClock(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
}

/** The calendar day it is in `timeZone` at `at`, "YYYY-MM-DD". */
export function localDateOf(at: Date, timeZone: string): string {
  return new Date(wallClock(at.getTime(), timeZone)).toISOString().slice(0, 10);
}

/** A real calendar date in "YYYY-MM-DD" form (so not 2026-02-30). */
export function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === value;
}

export function nextDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
}

/**
 * The first instant of `date` in `timeZone`. Around a clock change midnight can
 * happen twice (take the earlier) or not at all (take the instant after the gap).
 */
export function localMidnightUtc(date: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T00:00:00Z`);
  const offsets = [wall - DAY_MS, wall + DAY_MS].map((at) => wallClock(at, timeZone) - at);
  const candidates = offsets.map((offset) => wall - offset);
  const exact = candidates.filter((at) => wallClock(at, timeZone) === wall);
  return new Date(exact.length ? Math.min(...exact) : Math.max(...candidates));
}

export interface Interval {
  /** Present when the request can't be answered; the rest is then unset. */
  error?: string;
  fromDate?: string;
  toDate?: string;
  /** Inclusive. */
  start?: Date;
  /** Exclusive: the first instant after `toDate`. */
  end?: Date;
}

/** No dates = today. `from` alone runs to today; `to` alone is that one day. */
export function resolveInterval(
  input: { from?: string; to?: string },
  timeZone: string,
  now: Date,
): Interval {
  const today = localDateOf(now, timeZone);
  const toDate = input.to ?? today;
  const fromDate = input.from ?? input.to ?? today;
  if (!isDateKey(fromDate) || !isDateKey(toDate)) {
    return { error: "Dates must be real calendar days written YYYY-MM-DD." };
  }
  if (fromDate > toDate) return { error: `from (${fromDate}) is after to (${toDate}).` };
  const days = Math.round((Date.parse(toDate) - Date.parse(fromDate)) / DAY_MS) + 1;
  if (days > MAX_INTERVAL_DAYS) {
    return { error: `One request covers at most ${MAX_INTERVAL_DAYS} days.` };
  }
  return {
    fromDate,
    toDate,
    start: localMidnightUtc(fromDate, timeZone),
    end: localMidnightUtc(nextDate(toDate), timeZone),
  };
}

/** Graded attempts grouped by card and rating. */
export interface AttemptGroup {
  flashcardId: string;
  rating: Rating;
  events: number;
  lastAt: Date;
}

export interface DeckTotals {
  deckId: string;
  events: number;
  uniqueCards: number;
}

export interface ReviewTotals {
  events: number;
  uniqueCards: number;
  lastReviewedAt: Date | null;
  byRating: Record<Rating, number>;
  /** One row per deck the cards sit in directly, so nothing is counted twice. */
  byDeck: DeckTotals[];
}

export function tallyReviews(
  groups: AttemptGroup[],
  deckOfCard: ReadonlyMap<string, string>,
): ReviewTotals {
  const byRating: Record<Rating, number> = { again: 0, hard: 0, good: 0, easy: 0 };
  const cards = new Set<string>();
  const decks = new Map<string, { events: number; cards: Set<string> }>();
  let events = 0;
  let last: Date | null = null;

  for (const group of groups) {
    events += group.events;
    byRating[group.rating] += group.events;
    cards.add(group.flashcardId);
    if (!last || group.lastAt > last) last = group.lastAt;

    const deckId = deckOfCard.get(group.flashcardId);
    if (!deckId) continue;
    const deck = decks.get(deckId) ?? { events: 0, cards: new Set<string>() };
    deck.events += group.events;
    deck.cards.add(group.flashcardId);
    decks.set(deckId, deck);
  }

  return {
    events,
    uniqueCards: cards.size,
    lastReviewedAt: last,
    byRating,
    byDeck: [...decks]
      .map(([deckId, d]) => ({ deckId, events: d.events, uniqueCards: d.cards.size }))
      .sort((a, b) => b.events - a.events || a.deckId.localeCompare(b.deckId)),
  };
}
