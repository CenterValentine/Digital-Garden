/**
 * Client for /api/reader/research/*. Search streams NDJSON events (one per
 * line) so results appear as each source answers.
 */

import type { FederationEvent } from "@/lib/domain/research/federate";
import type { SourceReport } from "@/lib/domain/research/federate";
import type { ReflowFormat, ResearchQuery, ResearchWorkNodeDto, SavedWorkRef, Work, WorkIdentifier } from "@/lib/domain/research/types";
import { ReaderApiError, readerCall } from "./api";

export type SearchStreamEvent =
  | FederationEvent
  /** Which of the merged Works the user already has, by Work key (sent after each "works" event). */
  | { type: "saved"; refs: Record<string, SavedWorkRef[]> }
  | { type: "done" }
  | { type: "error"; message: string };

export interface SearchBody {
  scope: string;
  query: ResearchQuery;
  include?: string[];
  exclude?: string[];
  cursors?: Record<string, string | null>;
}

export async function streamResearchSearch(
  body: SearchBody,
  onEvent: (event: SearchStreamEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const response = await fetch("/api/reader/research/search", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok || !response.body) {
    const error = (await response.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
    throw new ReaderApiError(
      error?.error?.message ?? `Search failed (${response.status})`,
      error?.error?.code ?? "HTTP_ERROR",
      response.status
    );
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffered += decoder.decode(value, { stream: true });
    let newline = buffered.indexOf("\n");
    while (newline >= 0) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (line) onEvent(JSON.parse(line) as SearchStreamEvent);
      newline = buffered.indexOf("\n");
    }
  }
  if (buffered.trim()) onEvent(JSON.parse(buffered) as SearchStreamEvent);
}

export type ResolveResult =
  | { kind: "work"; identifier: WorkIdentifier; work: Work; reports: SourceReport[]; cached: boolean; saved: SavedWorkRef[] }
  | { kind: "none"; identifier: WorkIdentifier; work: null; reports: SourceReport[]; cached: boolean }
  | { kind: "link"; identifier: WorkIdentifier; link: { title: string; url: string; type: string } | null; work: null; reports: [] };

export interface SaveResult {
  contentId: string;
  /** What to open: the node, or — for a shortcut — its target. */
  openId: string;
  title: string;
  parentId: string | null;
  duplicate: boolean;
  copyPolicy: "stored" | "on-demand" | "link";
  /** "shortcut" when "add again" placed a shortcut to the existing stored file. */
  kind: "node" | "shortcut";
  folderTitle: string | null;
}

export interface ConnectionsResult {
  works: Work[];
  source: string | null;
  next: string | null;
  total: number | null;
  saved: Record<string, SavedWorkRef[]>;
}

export interface CitationImportResult {
  format: "bibtex" | "ris" | "csl-json";
  total: number;
  created: number;
  duplicates: number;
  skipped: Array<{ title: string; reason: string }>;
  /** null when nothing new arrived. */
  folderId: string | null;
  folderTitle: string | null;
}

export interface ZoteroSyncResult {
  done: boolean;
  folders: number;
  items: { created: number; updated: number; adopted: number; skipped: number };
  copies: number;
  annotations: { created: number; updated: number; removed: number };
  keptDeleted: number;
  rootFolderId: string | null;
}

export interface HypothesisImportResult {
  read: number;
  matched: number;
  toNotes: number;
  notes: number;
  skipped: number;
}

const post = <T,>(url: string, body: unknown = {}) =>
  readerCall<T>(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export interface ResearchRunDto {
  id: string;
  kind: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  question: string;
  scopeId: string | null;
  progress: Array<{ at: string; label: string; detail?: string }>;
  result: { folderId?: string; noteContentId?: string; cited?: Array<{ n: number; title: string; contentId?: string }> } | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface FollowWorkLite {
  key: string;
  title: string;
  year: number | null;
  venue: string | null;
  authors: string;
  identifiers: Record<string, string[]>;
  landingUrl: string | null;
}

export interface FollowDto {
  contentId: string;
  kind: "search" | "citations";
  scopeId: string | null;
  text: string | null;
  newCount: number;
  latest: FollowWorkLite[];
  lastCheckedAt: string | null;
}

export const researchApi = {
  ask: (question: string, scope: string, parentId: string | null) => post<ResearchRunDto>("/api/reader/research/ask", { question, scope, parentId }),
  runs: () => readerCall<{ runs: ResearchRunDto[] }>("/api/reader/research/runs"),
  run: (id: string) => readerCall<ResearchRunDto>(`/api/reader/research/runs/${id}`),
  cancelRun: (id: string) => post<ResearchRunDto>(`/api/reader/research/runs/${id}/cancel`),
  screen: (criteria: string, items: Array<{ key: string; title: string; abstract?: string | null; year?: number | null; type?: string; venue?: string | null }>) =>
    post<{ verdicts: Record<string, { verdict: "include" | "exclude" | "maybe"; reason: string }> }>("/api/reader/research/screen", { criteria, items }),
  followSearch: (scope: string, text: string, parentId: string | null) => post<FollowDto>("/api/reader/research/follows", { kind: "search", scope, text, parentId }),
  followCitations: (contentId: string) => post<FollowDto>("/api/reader/research/follows", { kind: "citations", contentId }),
  follow: (contentId: string) => readerCall<{ follow: FollowDto | null }>(`/api/reader/research/follows/${contentId}`),
  checkFollow: (contentId: string) => post<{ follow: FollowDto }>(`/api/reader/research/follows/${contentId}/check`),
  seenFollow: (contentId: string) => post<{ follow: FollowDto }>(`/api/reader/research/follows/${contentId}/seen`),
  unfollow: (contentId: string) => readerCall<{ follow: null }>(`/api/reader/research/follows/${contentId}`, { method: "DELETE" }),
  /** One bounded step of the Zotero sync; call again while `done` is false. */
  zoteroSync: () => post<ZoteroSyncResult>("/api/reader/research/zotero/sync"),
  zoteroCollections: () => readerCall<{ collections: Array<{ key: string; name: string; parent: string | null }> }>("/api/reader/research/zotero/collections"),
  saveToZotero: (contentId: string, collectionKey: string | null) =>
    post<{ key: string; url: string }>("/api/reader/research/zotero/save", { contentId, collectionKey }),
  /** Plain English → { scope, query, note } through the user's "research-query" model route. */
  plainQuery: (text: string, scope: string) => post<{ scope: string; query: string; note: string }>("/api/reader/research/plain", { text, scope }),
  papersTable: (parentId: string | null) => post<{ contentId: string; title: string; folderId: string | null }>("/api/reader/research/papers-table", { parentId }),
  importHypothesis: (parentId: string | null) => post<HypothesisImportResult>("/api/reader/research/hypothesis", { parentId }),
  /** A BibTeX / RIS / CSL-JSON file's text → a new folder of Works under `parentId`. */
  importFile: (body: { text: string; fileName?: string; parentId?: string | null }) =>
    readerCall<CitationImportResult>("/api/reader/research/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  /** A Work's references, citing works or related works. */
  connections: (key: string, kind: "references" | "citedBy" | "related", options: { cursor?: string | null; source?: string | null } = {}) => {
    const params = new URLSearchParams({ key, kind });
    if (options.cursor) params.set("cursor", options.cursor);
    if (options.source) params.set("source", options.source);
    return readerCall<ConnectionsResult>(`/api/reader/research/connections?${params.toString()}`);
  },
  /** A saved paper's reflowable full text (sections of HTML), fetched on demand. */
  fullText: (contentId: string) =>
    readerCall<{ format: ReflowFormat; title: string; sections: Array<{ id: string; title: string; html: string }>; sourceUrl: string; host: string }>(
      `/api/reader/research/fulltext?contentId=${contentId}`
    ),
  /** A saved research node (WorkMeta + its link), for the reader's viewer. */
  work: (contentId: string) => readerCall<ResearchWorkNodeDto>(`/api/reader/research/work/${contentId}`),
  resolve: (q: string, options: { quick?: boolean } = {}) =>
    readerCall<ResolveResult>(`/api/reader/research/resolve?q=${encodeURIComponent(q)}${options.quick ? "&quick=1" : ""}`),
  save: (body: {
    key: string;
    identifiers?: WorkIdentifier[];
    parentId?: string | null;
    /** "top" (default) or right after a sibling the picker chose. */
    place?: "top" | { afterId: string };
    /** Add another copy even though the Work is already in the library (a shortcut, for a stored PDF). */
    again?: boolean;
    fallback?: Work;
    sourceAdapter?: string;
  }) =>
    readerCall<SaveResult>("/api/reader/research/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
};
