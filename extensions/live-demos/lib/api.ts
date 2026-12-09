/**
 * Client calls for Live Demos. Mirrors the shapes in server/service.ts
 * without importing it (that module pulls in Prisma).
 */

import type { DemoPreflightResult } from "./preflight";
import type { DemoChangeSource } from "./demo-settings";
import type { WorkspaceView } from "./workspace-policy";
import type { DemoBackendSummary } from "./actions";

/** One vendor account the owner vouches for as a test account (Settings → Live Demos). */
export interface TestAccountDto {
  vendor: "stripe" | "hubspot" | "intercom";
  accountId: string;
  label: string;
  addedAt: string;
}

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
  backend: DemoBackendSummary;
}

/** Every demo of the signed-in user, last 7 days (the Demos overview). */
export interface DemosOverviewDto {
  demos: Array<{
    contentId: string;
    title: string;
    slug: string;
    effectiveStatus: string;
    views7d: number;
    actions7d: { ok: number; denied: number; limited: number; error: number };
  }>;
  /** The most-refused calls (denied / limited / error) by reason. */
  topRefusals: Array<{ demoTitle: string; action: string; outcome: string; reason: string; count: number }>;
  /** Visitors (hashed IP) most often rate-limited. */
  topLimitedVisitors: Array<{ ipHash: string; demoTitle: string; count: number }>;
  sandboxSpend: { spentUsd: number; capUsd: number };
  demosDisabled: boolean;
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

/** A prospect's chat with the demo assistant (L5) — mirrors server/transcripts.ts. */
export interface DemoTranscriptDto {
  id: string;
  title: string | null;
  visitor: string;
  draft: boolean;
  startedAt: string;
  updatedAt: string;
  expiresAt: string | null;
  messages: number;
  costUsd: number;
}

export interface DemoTranscriptMessageDto {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  costUsd: number | null;
  tools: Array<{ alias: string; outcome: string }>;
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
  update: (
    id: string,
    patch: {
      expiresAt?: string | null;
      paused?: boolean;
      toolchain?: boolean;
      action?: { alias: string; enabled: boolean };
      thirdPartyInDrafts?: boolean;
    },
  ) =>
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
  data: async (id: string, op: "clear" | "save-seed" | "reset" | "delete", database: string) => {
    const response = await fetch(`/api/live-demos/${id}/data`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, database }),
    });
    const body = (await response.json().catch(() => ({}))) as Envelope<DemoSummaryDto> & { message?: string };
    return response.ok && body.success
      ? { data: body.data, message: body.message ?? "Done.", status: response.status }
      : { error: body.error?.message ?? `Request failed (${response.status})`, status: response.status };
  },
  overview: () => call<DemosOverviewDto>("/api/live-demos/overview"),
  linkEnv: (id: string, envIds: string[]) =>
    call<{ linkedEnvIds: string[] }>(`/api/live-demos/${id}/env-links`, { method: "PUT", body: JSON.stringify({ envIds }) }),
  deleteRecords: (id: string, eventIds: string[]) =>
    call<{ deleted: number; failed: Array<{ id: string; error: string }> }>(`/api/live-demos/${id}/records`, { method: "POST", body: JSON.stringify({ eventIds }) }),
  transcripts: (id: string) => call<{ transcripts: DemoTranscriptDto[]; spentTodayUsd: number }>(`/api/live-demos/${id}/transcripts`),
  transcript: (id: string, conversationId: string) =>
    call<{ messages: DemoTranscriptMessageDto[] }>(`/api/live-demos/${id}/transcripts/${conversationId}`),
  deleteTranscript: (id: string, conversationId: string) =>
    call<{ deleted: boolean }>(`/api/live-demos/${id}/transcripts/${conversationId}`, { method: "DELETE" }),
  testAccounts: () => call<TestAccountDto[]>("/api/live-demos/test-accounts"),
  saveTestAccounts: (accounts: TestAccountDto[]) =>
    call<TestAccountDto[]>("/api/live-demos/test-accounts", { method: "PUT", body: JSON.stringify({ accounts }) }),
  suggestSlug: (name: string) => call<SlugCheckDto>(`/api/live-demos/slug?name=${encodeURIComponent(name)}`),
  location: (parentId: string | null) =>
    call<{ id: string | null; title: string; movedBesideDemo: string | null }>(
      `/api/live-demos/location${parentId ? `?parentId=${encodeURIComponent(parentId)}` : ""}`,
    ),
  checkSlug: (slug: string) => call<SlugCheckDto>(`/api/live-demos/slug?slug=${encodeURIComponent(slug)}`),
};
