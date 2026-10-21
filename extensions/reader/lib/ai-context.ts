/**
 * What the AI chat should know is open in the reader (`ExtensionRuntime.aiContext`).
 *
 * Read at send time from the reader's own stores — no fetch. It covers what
 * the server can't see: the virtual tabs (Library, Research, a scripture
 * collection), and WHERE the user is inside a book, paper or PDF (chapter,
 * page, verse). The server already reads a bound book's highlights and a
 * saved paper's metadata (its capsules); this adds position and the search.
 */

import type { ExtensionAiContext } from "@/lib/extensions/types";
import { corpusIdFromTabId } from "@/lib/domain/scripture/types";
import type { Work } from "@/lib/domain/research/types";
import { researchScope } from "@/lib/domain/research/scopes";
import { useNavigationHistoryStore } from "@/state/navigation-history-store";
import { READER_LIBRARY_CONTENT_ID, READER_RESEARCH_CONTENT_ID, READER_SCRIPTURES_CONTENT_ID } from "../manifest";
import { useReaderSession } from "../state/reader-store";
import { useResearchStore } from "../state/research-store";

const clip = (text: string | null | undefined, max: number) =>
  text ? (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text) : "";

function workLine(work: Work): string {
  const authors = work.authors.slice(0, 3).map((author) => author.name).join(", ") + (work.authors.length > 3 ? " et al." : "");
  return [work.title, work.year, authors, work.venue, work.key].filter(Boolean).join(" · ");
}

/** The latest place a viewer recorded for this content, in any pane ("Alma 32"). */
function lastLocationLabel(contentId: string): string | null {
  const panes = useNavigationHistoryStore.getState().byPaneId;
  let best: { label: string; at: number } | null = null;
  for (const pane of Object.values(panes)) {
    for (const item of pane.history) {
      if (item.contentId === contentId && item.label && (!best || item.timestamp >= best.at)) best = { label: item.label, at: item.timestamp };
    }
  }
  return best?.label ?? null;
}

function researchSearchContext(): ExtensionAiContext {
  const state = useResearchStore.getState();
  const scope = researchScope(state.scope);
  const lines = [`Research search — scope: ${scope?.label ?? state.scope}.`];
  if (state.text.trim()) lines.push(`Query: ${state.text.trim()}`);
  if (state.works.length) {
    lines.push(`Results shown (${state.works.length}${state.works.length > 10 ? ", first 10" : ""}):`);
    state.works.slice(0, 10).forEach((work, index) => lines.push(`${index + 1}. ${workLine(work)}`));
  } else if (state.status === "done") {
    lines.push("No results.");
  }
  const selected = state.works.find((work) => work.key === state.selectedKey);
  if (selected) {
    lines.push(`Selected: ${workLine(selected)}`);
    if (selected.tldr ?? selected.abstract) lines.push(`Abstract: ${clip(selected.tldr ?? selected.abstract, 900)}`);
  }
  return { title: "Research", summary: lines.join("\n") };
}

export function readerAiContext(contentId: string): ExtensionAiContext | null {
  if (contentId === READER_RESEARCH_CONTENT_ID) return researchSearchContext();
  if (contentId === READER_LIBRARY_CONTENT_ID) {
    return { title: "Library", summary: "The reader's Library tab: the user's books, link books and shelves (no single book is open)." };
  }
  if (contentId === READER_SCRIPTURES_CONTENT_ID) {
    return { title: "Scriptures", summary: "The scripture catalog: the collections the user can open (no passage is open)." };
  }

  const session = useReaderSession.getState();
  const open = session.openBooks[contentId];
  const where = lastLocationLabel(contentId) ?? open?.currentLabel ?? null;
  const asked = session.askedSelections[contentId];
  const selected = asked ? `\nThe passage the user asked about${asked.where ? ` (${asked.where})` : ""}: “${clip(asked.text, 1_500)}”` : "";
  const withSelection = (context: ExtensionAiContext): ExtensionAiContext => ({ ...context, summary: context.summary + selected });

  const corpus = corpusIdFromTabId(contentId);
  if (corpus) {
    return withSelection({
      title: where ?? "Scriptures",
      summary: [`A scripture collection (${corpus}).`, where ? `Open at: ${where}.` : "At its contents (no chapter open)."].join(" "),
    });
  }

  const paper = useResearchStore.getState().openWorks[contentId];
  if (paper) {
    const work = paper.work;
    const lines = [`Paper: ${workLine(work)}`, `Type: ${work.type}.`];
    if (where) lines.push(`The user is at: ${where}.`);
    if (work.abstract) lines.push(`Abstract: ${clip(work.abstract, 1_200)}`);
    if (open?.annotations.length) lines.push(`${open.annotations.length} highlight(s)/note(s) on it.`);
    return withSelection({ title: work.title, summary: lines.join("\n") });
  }

  if (open) {
    const selection = session.sidebarSelection[contentId];
    const book = selection?.kind === "book" ? selection.book : null;
    const lines = [
      book ? `Book: ${[book.title, book.authors.join(", "), book.publishedYear].filter(Boolean).join(" · ")}` : "A book or document open in the reader.",
    ];
    if (where) lines.push(`The user is at: ${where}.`);
    if (open.toc.length) lines.push(`Contents: ${clip(open.toc.map((item) => item.label).join(" | "), 800)}`);
    if (open.annotations.length) lines.push(`${open.annotations.length} highlight(s)/note(s).`);
    return withSelection({ title: book?.title ?? where ?? "Reader", summary: lines.join("\n") });
  }
  return null;
}
