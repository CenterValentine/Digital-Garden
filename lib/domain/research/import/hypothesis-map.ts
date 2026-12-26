/**
 * Hypothesis rows → reader annotations (pure) — the testable half of
 * server/hypothesis.ts. Hypothesis anchors with the same W3C
 * TextQuoteSelector the reader re-finds (`lib/domain/reader/anchoring.ts`).
 */

import type { ReaderLocator } from "@/lib/domain/reader/types";
import { identifierKey, identifiersFromUrl } from "../identifiers";

export interface HypothesisRow {
  id: string;
  uri: string;
  text?: string;
  tags?: string[];
  updated: string;
  document?: { title?: string[] };
  target?: Array<{ selector?: Array<{ type: string; exact?: string; prefix?: string; suffix?: string }> }>;
}

/** The TextQuoteSelector a row is anchored by, if any (page notes have none). */
export function quoteOf(row: HypothesisRow): { exact: string; prefix?: string; suffix?: string } | null {
  for (const target of row.target ?? []) {
    const quote = target.selector?.find((selector) => selector.type === "TextQuoteSelector" && selector.exact);
    if (quote?.exact) return { exact: quote.exact, prefix: quote.prefix, suffix: quote.suffix };
  }
  return null;
}

export function locatorFromHypothesis(row: HypothesisRow): ReaderLocator {
  const quote = quoteOf(row);
  return {
    locations: {},
    ...(quote ? { text: { before: quote.prefix?.slice(-200), highlight: quote.exact.slice(0, 20_000), after: quote.suffix?.slice(0, 200) } } : {}),
    label: "Hypothesis",
  };
}

/** The identifier keys a row's URL carries (no bare-URL keys for urn:x-pdf fingerprints). */
export function rowKeys(row: HypothesisRow): string[] {
  return identifiersFromUrl(row.uri).map(identifierKey);
}

