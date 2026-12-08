/**
 * Client calls for Live Demos. Mirrors the shapes in server/service.ts
 * without importing it (that module pulls in Prisma).
 */

import type { DemoPreflightResult } from "./preflight";
import type { DemoChangeSource } from "./demo-settings";
import type { WorkspaceView } from "./workspace-policy";

export interface DemoSummaryDto {
  contentId: string;
  title: string;
  slug: string;
  status: string;
  effectiveStatus: string;
  expiresAt: string | null;
  publishedAt: string | null;
  siteRootId: string | null;
  siteRootTitle: string | null;
  currentReleaseId: string | null;
  url: string;
  originConfigured: boolean;
  releases: Array<{ id: string; publishedAt: string; publishedBy: string; fileCount: number; totalBytes: number }>;
  views: { total: number; visitors: number; last: string | null; last7Days: number };
  toolchain: boolean;
  toolchainSuggested: boolean;
  lastChange: { source: DemoChangeSource; at: string; path: string | null } | null;
  workspace: WorkspaceView;
  sandboxSpend: { spentUsd: number; capUsd: number } | null;
}

export interface PublishResultDto {
  published: boolean;
  releaseId?: string;
  fileCount?: number;
  totalBytes?: number;
  preflight: DemoPreflightResult;
  url?: string;
}

export interface SlugCheckDto {
  slug: string;
  valid: boolean;
  available: boolean;
  reason: string | null;
  origin: string;
}

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code: string; message: string };
}

async function call<T>(url: string, init?: RequestInit): Promise<{ data?: T; error?: string; status: number }> {
  const response = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await response.json().catch(() => ({}))) as Envelope<T>;
  if (!response.ok || !body.success) {
    return { data: body.data, error: body.error?.message ?? `Request failed (${response.status})`, status: response.status };
  }
  return { data: body.data, status: response.status };
}

export const liveDemosApi = {
  summary: (id: string) => call<DemoSummaryDto>(`/api/live-demos/${id}`),
  update: (id: string, patch: { expiresAt?: string | null; paused?: boolean; toolchain?: boolean }) =>
    call<DemoSummaryDto>(`/api/live-demos/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  preflight: (id: string) =>
    call<PublishResultDto>(`/api/live-demos/${id}/publish`, { method: "POST", body: JSON.stringify({ dryRun: true }) }),
  publish: (id: string) => call<PublishResultDto>(`/api/live-demos/${id}/publish`, { method: "POST", body: "{}" }),
  unpublish: (id: string) => call<DemoSummaryDto>(`/api/live-demos/${id}/publish`, { method: "DELETE" }),
  preview: (id: string) =>
    call<{ url: string; expiresAt: string }>(`/api/live-demos/${id}/preview`, { method: "POST", body: "{}" }),
  rollback: (id: string, releaseId: string) =>
    call<DemoSummaryDto>(`/api/live-demos/${id}/rollback`, { method: "POST", body: JSON.stringify({ releaseId }) }),
  startWorkspace: (id: string) => call<DemoSummaryDto>(`/api/live-demos/${id}/workspace`, { method: "POST", body: "{}" }),
  stopWorkspace: (id: string) => call<DemoSummaryDto>(`/api/live-demos/${id}/workspace`, { method: "DELETE" }),
  suggestSlug: (name: string) => call<SlugCheckDto>(`/api/live-demos/slug?name=${encodeURIComponent(name)}`),
  location: (parentId: string | null) =>
    call<{ id: string | null; title: string; movedBesideDemo: string | null }>(
      `/api/live-demos/location${parentId ? `?parentId=${encodeURIComponent(parentId)}` : ""}`,
    ),
  checkSlug: (slug: string) => call<SlugCheckDto>(`/api/live-demos/slug?slug=${encodeURIComponent(slug)}`),
};
