/**
 * Demo assistant transcripts (LIVE-DEMOS-PLAN §7, D5) and the daily demo sweep.
 *
 * A prospect's chat is a `Conversation` with `demoId` set. The owner reads it
 * HERE — the demo's Live Demo tab — and nowhere else: every owner chat surface
 * filters `OWNER_CONVERSATION` (`demoId: null`). This module and
 * ./assistant.ts are the only readers that select a demo's conversations
 * (pinned by `pnpm demos:gateway:check`).
 *
 * `sweepDemoData` (daily, /api/cron/demo-sweep) HARD-deletes transcripts past
 * `expiresAt` — they are not the owner's content, so they skip the trash —
 * prunes LOG `DemoEvent` rows older than 90 days (never `record` / `change`),
 * and lapsed draft tokens.
 */

import "server-only";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/database/client";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { readPersistedCost } from "@/lib/features/ai-connections/usage/pricing";
import { loadOwnedDemo } from "./service";

export const DEMO_EVENT_RETENTION_DAYS = 90;
/**
 * Only LOG kinds are pruned. `record` rows are the owner's list of vendor
 * records to bulk-delete (V9) and `change` rows say who last changed the demo;
 * both stay as long as the demo does.
 */
export const PRUNABLE_DEMO_EVENT_KINDS = ["view", "action", "track", "hook", "ai", "sync-limit"] as const;

export interface DemoTranscriptSummary {
  id: string;
  title: string | null;
  /** The first 8 characters of the visitor id: enough to tell visitors apart, nothing more. */
  visitor: string;
  draft: boolean;
  startedAt: string;
  updatedAt: string;
  expiresAt: string | null;
  messages: number;
  costUsd: number;
}

export interface DemoTranscriptMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  costUsd: number | null;
  tools: Array<{ alias: string; outcome: string }>;
}

function textOf(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => (p && typeof p === "object" && (p as { type?: unknown }).type === "text" ? String((p as { text?: unknown }).text ?? "") : ""))
    .join("");
}

/** The demo's transcripts, newest first. */
export async function listDemoTranscripts(demo: { contentId: string; ownerId: string }, limit = 50): Promise<DemoTranscriptSummary[]> {
  const rows = await prisma.conversation.findMany({
    where: { demoId: demo.contentId, ownerId: demo.ownerId, deletedAt: null },
    orderBy: { updatedAt: "desc" },
    take: Math.min(Math.max(limit, 1), 200),
    select: {
      id: true,
      title: true,
      visitorId: true,
      createdAt: true,
      updatedAt: true,
      expiresAt: true,
      messages: { where: { isHidden: false }, select: { role: true, metadata: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    visitor: (r.visitorId ?? "").slice(0, 8),
    draft: r.visitorId === "owner-draft",
    startedAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    expiresAt: r.expiresAt?.toISOString() ?? null,
    messages: r.messages.length,
    costUsd: r.messages.reduce((n, m) => n + (m.role === "assistant" ? (readPersistedCost((m.metadata as { cost?: unknown } | null)?.cost)?.usd ?? 0) : 0), 0),
  }));
}

/** One transcript's messages, oldest first; null when it isn't this demo's. */
export async function readDemoTranscript(demo: { contentId: string; ownerId: string }, conversationId: string): Promise<DemoTranscriptMessage[] | null> {
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return null;
  const conv = await prisma.conversation.findFirst({
    where: { id: conversationId, demoId: demo.contentId, ownerId: demo.ownerId, deletedAt: null },
    select: { messages: { where: { isHidden: false }, orderBy: { createdAt: "asc" }, select: { id: true, role: true, parts: true, metadata: true, createdAt: true } } },
  });
  if (!conv) return null;
  return conv.messages.map((m) => {
    const meta = (m.metadata ?? null) as { cost?: unknown; liveDemo?: { tools?: unknown } } | null;
    const tools = Array.isArray(meta?.liveDemo?.tools) ? (meta!.liveDemo!.tools as Array<{ alias: string; outcome: string }>) : [];
    return {
      id: m.id,
      role: m.role === "assistant" ? "assistant" : "user",
      text: textOf(m.parts),
      at: m.createdAt.toISOString(),
      costUsd: m.role === "assistant" ? (readPersistedCost(meta?.cost)?.usd ?? null) : null,
      tools,
    };
  });
}

/** The owner deletes a transcript now (hard delete, like the sweep). */
export async function deleteDemoTranscript(demo: { contentId: string; ownerId: string }, conversationId: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return false;
  const { count } = await prisma.conversation.deleteMany({ where: { id: conversationId, demoId: demo.contentId, ownerId: demo.ownerId } });
  return count > 0;
}

/** Today's assistant spend for this demo (UTC day), for the tab. */
export async function demoAssistantSpendToday(demoId: string, now = new Date()): Promise<number> {
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const agg = await prisma.demoEvent.aggregate({ where: { demoId, kind: "ai", at: { gte: dayStart } }, _sum: { costUsd: true } });
  return agg._sum.costUsd ?? 0;
}

/** Today's assistant spend across every demo (UTC day), for the admin page. */
export async function allAssistantSpendToday(now = new Date()): Promise<number> {
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const agg = await prisma.demoEvent.aggregate({ where: { kind: "ai", at: { gte: dayStart } }, _sum: { costUsd: true } });
  return agg._sum.costUsd ?? 0;
}

export interface DemoSweepResult {
  transcriptsDeleted: number;
  eventsPruned: number;
  tokensPruned: number;
}

/** The daily sweep (§7): expired transcripts, old events, lapsed draft tokens. */
export async function sweepDemoData(now = new Date()): Promise<DemoSweepResult> {
  const transcripts = await prisma.conversation.deleteMany({ where: { demoId: { not: null }, expiresAt: { lt: now } } });
  const cutoff = new Date(now.getTime() - DEMO_EVENT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const events = await prisma.demoEvent.deleteMany({ where: { at: { lt: cutoff }, kind: { in: [...PRUNABLE_DEMO_EVENT_KINDS] } } });
  const tokens = await prisma.demoPreviewToken.deleteMany({ where: { expiresAt: { lt: now } } });
  return { transcriptsDeleted: transcripts.count, eventsPruned: events.count, tokensPruned: tokens.count };
}

// ── Routes (owner only) ────────────────────────────────────────────────────

type IdParams = { params: Promise<{ id: string }> };
type TranscriptParams = { params: Promise<{ id: string; conversationId: string }> };

function errorResponse(status: number, code: string, message: string) {
  return NextResponse.json({ success: false, error: { code, message } }, { status });
}

function handleError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  const isAuth = message === "Unauthorized" || message.toLowerCase().includes("auth");
  return errorResponse(isAuth ? 401 : 500, isAuth ? "UNAUTHORIZED" : "INTERNAL_ERROR", isAuth ? message : fallback);
}

/** GET /api/live-demos/[id]/transcripts — the list, plus today's spend. */
export async function getTranscripts(_request: Request, { params }: IdParams) {
  try {
    const session = await requireAuth();
    const { id } = await params;
    const demo = await loadOwnedDemo(id, session.user.id);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    const [transcripts, spentTodayUsd] = await Promise.all([listDemoTranscripts(demo), demoAssistantSpendToday(demo.contentId)]);
    return NextResponse.json({ success: true, data: { transcripts, spentTodayUsd } });
  } catch (error) {
    return handleError(error, "Couldn't load the transcripts.");
  }
}

/** GET /api/live-demos/[id]/transcripts/[conversationId] — one transcript. */
export async function getTranscript(_request: Request, { params }: TranscriptParams) {
  try {
    const session = await requireAuth();
    const { id, conversationId } = await params;
    const demo = await loadOwnedDemo(id, session.user.id);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    const messages = await readDemoTranscript(demo, conversationId);
    if (!messages) return errorResponse(404, "NOT_FOUND", "Transcript not found.");
    return NextResponse.json({ success: true, data: { messages } });
  } catch (error) {
    return handleError(error, "Couldn't load the transcript.");
  }
}

/** DELETE /api/live-demos/[id]/transcripts/[conversationId] — delete now. */
export async function deleteTranscript(_request: Request, { params }: TranscriptParams) {
  try {
    const session = await requireAuth();
    const { id, conversationId } = await params;
    const demo = await loadOwnedDemo(id, session.user.id);
    if (!demo) return errorResponse(404, "NOT_FOUND", "Live Demo not found.");
    if (!(await deleteDemoTranscript(demo, conversationId))) return errorResponse(404, "NOT_FOUND", "Transcript not found.");
    return NextResponse.json({ success: true, data: { deleted: true } });
  } catch (error) {
    return handleError(error, "Couldn't delete the transcript.");
  }
}
