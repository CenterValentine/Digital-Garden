"use client";

/**
 * Offer the garden to in-browser AI agents through WebMCP (MCP-APPS-PLAN §7).
 *
 * Mounted in the workspace only, which is signed-in only, so the tools exist
 * exactly when there is a person whose notes they would read. A browser without
 * `navigator.modelContext` costs one property lookup: the module that holds the
 * tools (and the Markdown code it pulls in) is loaded only after that finds
 * something.
 *
 * The tools act with the person's own session, which is why this phase is read
 * and navigate only; see `lib/domain/webmcp/tools.ts`.
 */

import { useEffect } from "react";
import { findModelContext } from "@/lib/domain/webmcp/model-context";
import type { GardenItem, SearchHit, WebMcpDeps } from "@/lib/domain/webmcp/tools";
import { openNow } from "@/lib/features/content/use-ai-open-requests";
import { useContentStore } from "@/state/content-store";

interface DetailBody {
  data?: {
    id?: string;
    title?: string;
    contentType?: string;
    note?: { tiptapJson?: unknown };
  };
}

interface SearchBody {
  data?: {
    items?: Array<{
      id: string;
      title: string;
      contentType: string;
      path?: string;
      note?: { searchText?: string | null };
      html?: { searchText?: string | null };
      code?: { searchText?: string | null };
    }>;
  };
}

async function readItem(id: string): Promise<GardenItem | null> {
  const response = await fetch(`/api/content/content/${encodeURIComponent(id)}`);
  if (!response.ok) return null;
  const body = (await response.json().catch(() => null)) as DetailBody | null;
  const data = body?.data;
  if (!data?.id || typeof data.title !== "string") return null;
  return {
    id: data.id,
    title: data.title,
    contentType: data.contentType ?? "item",
    bodyJson: data.note?.tiptapJson,
  };
}

async function search(query: string, limit: number): Promise<SearchHit[]> {
  const response = await fetch(`/api/content/search?query=${encodeURIComponent(query)}`);
  if (!response.ok) return [];
  const body = (await response.json().catch(() => null)) as SearchBody | null;
  return (body?.data?.items ?? []).slice(0, limit).map((item) => ({
    id: item.id,
    title: item.title,
    contentType: item.contentType,
    path: item.path,
    text: item.note?.searchText ?? item.html?.searchText ?? item.code?.searchText ?? undefined,
  }));
}

const PAGE_DEPS: WebMcpDeps = {
  openContentId: () => useContentStore.getState().selectedContentId,
  readItem,
  search,
  openItem: async (id) => {
    // The same placement the person chose for links (Settings → Links & Desktop).
    openNow(id);
  },
};

export function useWebMcp(): void {
  useEffect(() => {
    const modelContext = findModelContext({
      navigator: typeof navigator === "undefined" ? undefined : navigator,
      document: typeof document === "undefined" ? undefined : document,
    });
    if (!modelContext) return;
    let cancelled = false;
    let dispose: (() => void) | null = null;
    void import("@/lib/domain/webmcp/tools").then(({ registerGardenWebMcp }) => {
      if (cancelled) return;
      dispose = registerGardenWebMcp(modelContext, PAGE_DEPS);
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, []);
}
