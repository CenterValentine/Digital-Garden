/**
 * Text-quote anchoring (client-safe, pure): find where a quoted passage lives
 * in a text, even after the text has shifted (RESEARCH-READER-PLAN.md §9.1).
 *
 * The W3C TextQuoteSelector — the quote plus a little context either side —
 * is the anchor every reader can fall back on when its native locator (an
 * EPUB CFI, a PDF page offset) no longer resolves: a re-fetched on-demand
 * paper, a book re-uploaded in another edition, a Kindle / Readwise /
 * Hypothesis / Zotero import that only ever knew the quote.
 *
 * Method (Hypothesis's `match-quote`): exact matches first; otherwise fuzzy
 * matches within an error budget (Myers' bit-vector algorithm via
 * `approx-string-match`, by Hypothesis's author). Every candidate is scored
 * on quote similarity, then prefix / suffix similarity, then nearness to a
 * position hint, so a phrase that occurs twice resolves to the right one.
 *
 * The DOM half (`collectText`, `rangeForOffsets`, `quoteSelectorForRange`)
 * maps a match back to a live Range in any document: a foliate section, a
 * reflowed article, a pdf.js text layer.
 */

import search from "approx-string-match";

export interface TextQuoteSelector {
  /** The quoted text itself. */
  exact: string;
  /** Text just before the quote (context for disambiguation). */
  prefix?: string;
  /** Text just after the quote. */
  suffix?: string;
}

export interface QuoteMatch {
  start: number;
  end: number;
  /** 0..1 — 1 is an exact quote with matching context. */
  score: number;
  /** Edit distance between the quote and what was found. */
  errors: number;
}

/** How much context to keep on each side when a selector is made. */
export const QUOTE_CONTEXT_CHARS = 32;

/** Below this score a candidate is not trusted (the quote is "orphaned"). */
export const MIN_QUOTE_SCORE = 0.5;

const QUOTE_WEIGHT = 50;
const PREFIX_WEIGHT = 20;
const SUFFIX_WEIGHT = 20;
const POSITION_WEIGHT = 2;

/** Similarity 0..1 of two strings via the edit distance of `b` inside `a`. */
function similarity(a: string, b: string): number {
  if (!a.length || !b.length) return 0;
  const matches = search(a, b, b.length);
  if (!matches.length) return 0;
  const best = matches.reduce((min, match) => (match.errors < min ? match.errors : min), b.length);
  return 1 - best / b.length;
}

/**
 * Find `selector` in `text`. `hint` is an expected start offset (where the
 * quote used to be), used only to break ties. Returns null when nothing
 * scores at least `MIN_QUOTE_SCORE`.
 */
export function matchQuote(text: string, selector: TextQuoteSelector, hint?: number): QuoteMatch | null {
  const quote = selector.exact;
  if (!quote || !text) return null;

  // Exact occurrences first — cheap and usually enough.
  const exact: Array<{ start: number; end: number; errors: number }> = [];
  for (let at = text.indexOf(quote); at !== -1 && exact.length < 64; at = text.indexOf(quote, at + 1)) {
    exact.push({ start: at, end: at + quote.length, errors: 0 });
  }
  // Otherwise fuzzy, within a budget that grows with the quote (capped: a
  // long quote with a few edits is still the quote; a short one is not).
  const candidates = exact.length
    ? exact
    : search(text, quote, Math.min(256, Math.floor(quote.length / 2))).slice(0, 64);
  if (!candidates.length) return null;

  const scoreOf = (candidate: { start: number; end: number; errors: number }) => {
    const quoteScore = 1 - candidate.errors / quote.length;
    const prefixScore = selector.prefix
      ? similarity(text.slice(Math.max(0, candidate.start - selector.prefix.length), candidate.start), selector.prefix)
      : 1;
    const suffixScore = selector.suffix
      ? similarity(text.slice(candidate.end, candidate.end + selector.suffix.length), selector.suffix)
      : 1;
    const positionScore = hint !== undefined ? 1 - Math.abs(candidate.start - hint) / text.length : 1;
    const raw =
      QUOTE_WEIGHT * quoteScore + PREFIX_WEIGHT * prefixScore + SUFFIX_WEIGHT * suffixScore + POSITION_WEIGHT * positionScore;
    return raw / (QUOTE_WEIGHT + PREFIX_WEIGHT + SUFFIX_WEIGHT + POSITION_WEIGHT);
  };

  let best: QuoteMatch | null = null;
  for (const candidate of candidates) {
    const score = scoreOf(candidate);
    if (!best || score > best.score) best = { start: candidate.start, end: candidate.end, score, errors: candidate.errors };
  }
  // The quote itself must be close: context can't rescue a bad quote match.
  if (!best || best.score < MIN_QUOTE_SCORE || best.errors > quote.length / 2) return null;
  return best;
}

/** A selector for `[start, end)` of `text`, with context either side. */
export function quoteSelectorForOffsets(text: string, start: number, end: number): TextQuoteSelector {
  return {
    exact: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - QUOTE_CONTEXT_CHARS), start),
    suffix: text.slice(end, end + QUOTE_CONTEXT_CHARS),
  };
}

// ── DOM ──────────────────────────────────────────────────────────────────

export interface CollectedText {
  text: string;
  /** Text nodes in document order with the offset each starts at in `text`. */
  nodes: Array<{ node: Text; start: number }>;
}

/** Every text node under `root`, concatenated (script / style excluded). */
export function collectText(root: Node): CollectedText {
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */, {
    acceptNode(node) {
      const parent = node.parentNode as Element | null;
      const tag = parent?.nodeName?.toLowerCase();
      return tag === "script" || tag === "style" ? 2 /* FILTER_REJECT */ : 1 /* FILTER_ACCEPT */;
    },
  });
  const nodes: CollectedText["nodes"] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node: node as Text, start: text.length });
    text += node.nodeValue ?? "";
  }
  return { text, nodes };
}

function locate(collected: CollectedText, offset: number, preferEnd: boolean): { node: Text; offset: number } | null {
  const { nodes } = collected;
  if (!nodes.length) return null;
  for (let index = 0; index < nodes.length; index++) {
    const { node, start } = nodes[index];
    const length = node.nodeValue?.length ?? 0;
    const end = start + length;
    // An offset on a boundary belongs to the next node when starting, the
    // previous one when ending — so a range never begins at a node's end.
    if (offset < end || (preferEnd && offset === end)) return { node, offset: offset - start };
  }
  const last = nodes[nodes.length - 1];
  return { node: last.node, offset: last.node.nodeValue?.length ?? 0 };
}

/** A live Range for `[start, end)` of `collected.text`. */
export function rangeForOffsets(collected: CollectedText, start: number, end: number): Range | null {
  const from = locate(collected, start, false);
  const to = locate(collected, end, true);
  if (!from || !to) return null;
  const range = from.node.ownerDocument.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

/** Offsets of a Range inside `collected.text`, or null when it lies outside. */
export function offsetsForRange(collected: CollectedText, range: Range): { start: number; end: number } | null {
  const position = (container: Node, offset: number): number | null => {
    if (container.nodeType === 3) {
      const entry = collected.nodes.find((candidate) => candidate.node === container);
      return entry ? entry.start + offset : null;
    }
    // An element boundary before `childNodes[offset]`: the first text node
    // at or after that child. Past the last child: the first text node after
    // the container (not inside it), else the end of the text.
    const child = container.childNodes[offset] ?? null;
    for (const entry of collected.nodes) {
      if (child) {
        if (child === entry.node || child.contains(entry.node) || (child.compareDocumentPosition(entry.node) & 4) !== 0) return entry.start;
      } else {
        const relation = container.compareDocumentPosition(entry.node);
        if ((relation & 4) !== 0 && (relation & 16) === 0) return entry.start;
      }
    }
    return collected.text.length;
  };
  const start = position(range.startContainer, range.startOffset);
  const end = position(range.endContainer, range.endOffset);
  return start === null || end === null ? null : { start, end };
}

/** The selector for a user's selection, to store beside its native locator. */
export function quoteSelectorForRange(root: Node, range: Range): TextQuoteSelector | null {
  const collected = collectText(root);
  const offsets = offsetsForRange(collected, range);
  return offsets ? quoteSelectorForOffsets(collected.text, offsets.start, offsets.end) : null;
}

/** Find `selector` under `root` and return a Range for it. */
export function anchorQuote(root: Node, selector: TextQuoteSelector, hint?: number): { range: Range; match: QuoteMatch } | null {
  const collected = collectText(root);
  const match = matchQuote(collected.text, selector, hint);
  if (!match) return null;
  const range = rangeForOffsets(collected, match.start, match.end);
  return range ? { range, match } : null;
}
