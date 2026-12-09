/**
 * The demo assistant (LIVE-DEMOS-PLAN §7, L5): `POST /_dg/api/<ai action>`.
 *
 * Runs after the gateway's shared checks (servable, declared, switched on,
 * body size, per-visitor limit). Then, in order:
 *   1. the admin switch (`liveDemos.assistant`, default OFF)
 *   2. the visitor's message (strict: `{ message, conversation? }`)
 *   3. the charter fence — the note must still be INSIDE the demo
 *   4. the owner's model route ("Live Demo assistant"); an unpriced model rests
 *   5. the budget, under a per-owner advisory lock: today's spend for this demo
 *      and for all the owner's demos, plus this reply's worst case, must fit;
 *      the reservation is a `DemoEvent` (kind "ai") whose `costUsd` becomes the
 *      actual cost when the reply ends
 *   6. the conversation — the visitor's own, unexpired, or a new one (D5)
 *   7. stream the reply; tools are ONLY this release's read-only actions,
 *      run through the gateway's own runner (switches, fences, limits, events)
 *
 * Budget, switch and routing refusals answer with a resting reply (200) so
 * the page's chat shows a message, never an error; the reason goes to the
 * DemoEvent for the owner.
 */

import "server-only";
import { streamText, stepCountIs, tool, type LanguageModel, type ModelMessage } from "ai";
import { z } from "zod/v4";
import { prisma } from "@/lib/database/client";
import { Prisma } from "@/lib/database/generated/prisma";
import { logger } from "@/lib/core/logger";
import type { JSONContent } from "@tiptap/core";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { resolveFeatureRoute } from "@/lib/domain/ai/features";
import { resolveChatModelFromConnection } from "@/lib/domain/ai/providers/registry";
import { computeTurnCost, PRICING_VERSION } from "@/lib/features/ai-connections/usage/pricing";
import type { ResolvedAction } from "../lib/actions";
import type { DeclaredInput } from "../lib/outbound";
import {
  ASSISTANT_RESTING_REPLY,
  DEMO_ASSISTANT_FEATURE_ID,
  DEMO_ASSISTANT_LIMITS,
  buildAssistantSystemPrompt,
  describeAssistantTool,
  isAssistantToolAction,
  overBudget,
  parseChatRequest,
  transcriptExpiry,
  utcDayStart,
  estimateReplyUsd,
  toolResultText,
} from "../lib/assistant";
import { renderCharterForAssistant } from "../lib/assistant-prompt";
import { demoOwnsNote } from "./actions";
import type { RunResult } from "./outbound";

export interface AssistantDemo {
  contentId: string;
  ownerId: string;
  slug: string;
  draft: boolean;
  actions: ResolvedAction[];
}

export interface AssistantDeps {
  /** Runs one of the demo's actions exactly as the gateway would (switch, fence, limits, event). */
  runAction: (alias: string, body: unknown) => Promise<RunResult>;
  /** Tests only (scripts/smoke-demo-gateway.ts): a model instead of the owner's route. Never reachable over HTTP. */
  model?: LanguageModel;
  modelId?: string;
  now?: Date;
}

const JSON_HEADERS = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

function json(status: number, body: unknown, extra?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

/** One event per reply attempt; refusals before the model are logged here too. */
async function logAssistantEvent(demo: AssistantDemo, alias: string, visitorId: string, ipHash: string | null, outcome: string, reason: string | null, costUsd: number | null): Promise<string | null> {
  try {
    const row = await prisma.demoEvent.create({
      data: { demoId: demo.contentId, kind: "ai", path: alias, visitorId, ipHash, outcome, reason: reason?.slice(0, 255) ?? null, draft: demo.draft, costUsd },
      select: { id: true },
    });
    return row.id;
  } catch {
    return null;
  }
}

function resting(reason: string, extra?: { conversation?: string | null }): { response: Response; reason: string } {
  return { response: json(200, { reply: ASSISTANT_RESTING_REPLY, resting: true, conversation: extra?.conversation ?? null }), reason };
}

/** The input schema the model sees for one tool, from the action's declared inputs. */
function toolSchema(inputs: DeclaredInput[]): z.ZodType<Record<string, unknown>> {
  const shape: Record<string, z.ZodType> = {};
  for (const input of inputs) {
    let field: z.ZodType =
      input.type === "number" ? z.number() : input.type === "boolean" ? z.boolean() : input.type === "choice" && input.options?.length ? z.enum(input.options as [string, ...string[]]) : z.string().max(2_000);
    if (!input.required) field = field.optional();
    shape[input.field] = field;
  }
  return z.object(shape) as unknown as z.ZodType<Record<string, unknown>>;
}

function messageText(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => (p && typeof p === "object" && (p as { type?: unknown }).type === "text" ? String((p as { text?: unknown }).text ?? "") : ""))
    .join("")
    .trim();
}

/** Today's spend: this demo's, and every demo of this owner. Call inside the lock. */
async function spentToday(tx: Prisma.TransactionClient, demo: AssistantDemo, dayStart: Date): Promise<{ demoUsd: number; ownerUsd: number }> {
  const rows = await tx.$queryRaw<Array<{ owner_usd: number; demo_usd: number }>>`
    SELECT COALESCE(SUM(e."costUsd"), 0)::float8 AS owner_usd,
           COALESCE(SUM(e."costUsd") FILTER (WHERE e."demoId" = ${demo.contentId}::uuid), 0)::float8 AS demo_usd
    FROM "DemoEvent" e
    JOIN "ContentNode" c ON c.id = e."demoId"
    WHERE c."ownerId" = ${demo.ownerId}::uuid AND e.kind = 'ai' AND e.at >= ${dayStart}`;
  return { demoUsd: Number(rows[0]?.demo_usd ?? 0), ownerUsd: Number(rows[0]?.owner_usd ?? 0) };
}

/** The visitor's own live conversation with this demo, or null. */
async function findVisitorConversation(demo: AssistantDemo, visitorId: string, id: string | null, now: Date) {
  if (!id) return null;
  return prisma.conversation.findFirst({
    where: { id, demoId: demo.contentId, visitorId, ownerId: demo.ownerId, deletedAt: null, expiresAt: { gt: now } },
    select: { id: true },
  });
}

/** Entry from the gateway for an `ai` action. */
export async function serveAssistant(
  demo: AssistantDemo,
  action: ResolvedAction,
  body: unknown,
  visitor: { id: string; ipHash: string | null },
  deps: AssistantDeps,
): Promise<Response> {
  const now = deps.now ?? new Date();
  const started = Date.now();
  const ai = action.ai;
  if (!ai) return json(409, { error: "This assistant has no settings." });

  const refuse = async (r: { response: Response; reason: string }, outcome = "denied") => {
    await logAssistantEvent(demo, action.alias, visitor.id, visitor.ipHash, outcome, r.reason, null);
    return r.response;
  };

  // 1. The admin switch.
  if (!(await getPlatformSetting("liveDemos.assistant"))) return refuse(resting("assistant switched off"));

  // 2. The message.
  const request = parseChatRequest(body);
  if (request.error) {
    await logAssistantEvent(demo, action.alias, visitor.id, visitor.ipHash, "denied", "invalid input", null);
    return json(400, { error: request.error });
  }

  // 3. The charter fence, on every call.
  if (!(await demoOwnsNote(demo, ai.charterId))) {
    await logAssistantEvent(demo, action.alias, visitor.id, visitor.ipHash, "error", "charter outside the demo", null);
    return json(409, { error: "This assistant's charter note isn't inside the demo any more." });
  }

  // 4. The model.
  let model = deps.model ?? null;
  let modelId = deps.modelId ?? "test-model";
  let providerId: string | null = null;
  if (!model) {
    const routes = await resolveFeatureRoute(demo.ownerId, DEMO_ASSISTANT_FEATURE_ID).catch(() => []);
    const route = routes[0];
    if (!route) return refuse(resting("no model route (Settings → AI → Feature Routing → Live Demo Assistant)"));
    model = await resolveChatModelFromConnection(route.connection, route.modelId);
    modelId = route.modelId;
    providerId = route.connection.presetId ?? route.connection.adapterKind ?? null;
  }

  const [charterNode, demoNode] = await Promise.all([
    prisma.contentNode.findFirst({ where: { id: ai.charterId, deletedAt: null }, select: { notePayload: { select: { tiptapJson: true } } } }),
    prisma.contentNode.findFirst({ where: { id: demo.contentId }, select: { title: true } }),
  ]);
  const charter = charterNode?.notePayload?.tiptapJson ? renderCharterForAssistant(charterNode.notePayload.tiptapJson as unknown as JSONContent) : "";

  // Tools: the release's read-only actions this assistant names, re-checked here too.
  const toolActions = ai.tools
    .map((alias) => demo.actions.find((a) => a.alias === alias))
    .filter((a): a is ResolvedAction => Boolean(a && isAssistantToolAction(a)));
  const toolInfo = toolActions.map((a) => ({ alias: a.alias, description: describeAssistantTool(a) }));
  const system = buildAssistantSystemPrompt({ demoTitle: demoNode?.title ?? demo.slug, charter, tools: toolInfo });

  const existing = await findVisitorConversation(demo, visitor.id, request.conversation ?? null, now);
  const history = existing
    ? await prisma.conversationMessage.findMany({
        where: { conversationId: existing.id, isHidden: false },
        orderBy: { createdAt: "desc" },
        take: DEMO_ASSISTANT_LIMITS.historyMessages,
        select: { role: true, parts: true },
      })
    : [];
  const turns = existing ? await prisma.conversationMessage.count({ where: { conversationId: existing.id, role: "user" } }) : 0;
  if (turns >= DEMO_ASSISTANT_LIMITS.maxTurnsPerConversation) {
    await logAssistantEvent(demo, action.alias, visitor.id, visitor.ipHash, "denied", "conversation turn limit", null);
    return json(200, { reply: "This conversation has reached its length limit. Start a new one to keep going.", ended: true, conversation: existing?.id ?? null });
  }
  const messages: ModelMessage[] = history
    .reverse()
    .map((m) => ({ role: m.role === "assistant" ? ("assistant" as const) : ("user" as const), content: messageText(m.parts) }))
    .filter((m) => m.content);
  messages.push({ role: "user", content: request.message! });

  // 5. The budget, under one lock per owner so concurrent replies can't both slip under it.
  const steps = toolActions.length ? DEMO_ASSISTANT_LIMITS.maxSteps : 1;
  const promptChars = system.length + messages.reduce((n, m) => n + String(m.content).length, 0);
  const reserve = deps.model ? 0.0001 : estimateReplyUsd(modelId, providerId, promptChars, steps);
  if (reserve === null) return refuse(resting(`model "${modelId}" has no price, so it can't be budgeted`));
  const globalBudget = await getPlatformSetting("liveDemos.assistantDailyUsd");
  const reservation = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`demo-ai:${demo.ownerId}`}))::text AS locked`;
    const spent = await spentToday(tx, demo, utcDayStart(now));
    const over = overBudget({ demoSpentUsd: spent.demoUsd, ownerSpentUsd: spent.ownerUsd, reserveUsd: reserve, demoBudgetUsd: ai.dailyBudgetUsd, globalBudgetUsd: globalBudget });
    if (over) return { over };
    const event = await tx.demoEvent.create({
      data: { demoId: demo.contentId, kind: "ai", path: action.alias, visitorId: visitor.id, ipHash: visitor.ipHash, outcome: "ok", reason: "reserved", draft: demo.draft, costUsd: reserve },
      select: { id: true },
    });
    return { eventId: event.id };
  });
  if (reservation.over) return refuse(resting(reservation.over === "demo" ? "demo daily budget reached" : "global daily budget reached"), "limited");
  const eventId = reservation.eventId!;

  // 6. The conversation (D5): owned by the demo's creator, filed under the demo, gone in 30 days.
  const conversationId =
    existing?.id ??
    (
      await prisma.conversation.create({
        data: {
          ownerId: demo.ownerId,
          demoId: demo.contentId,
          visitorId: visitor.id,
          expiresAt: transcriptExpiry(now),
          title: `${demo.draft ? "Draft test" : "Visitor"} · ${now.toISOString().slice(0, 16).replace("T", " ")} UTC`,
        },
        select: { id: true },
      })
    ).id;
  await prisma.conversationMessage.create({
    data: { conversationId, role: "user", parts: [{ type: "text", text: request.message }] as unknown as Prisma.InputJsonValue, textCache: request.message },
  });

  // 7. The reply.
  const toolCalls: Array<{ alias: string; outcome: string }> = [];
  const tools = Object.fromEntries(
    toolActions.map((a) => [
      a.alias,
      tool({
        description: describeAssistantTool(a),
        inputSchema: toolSchema(a.kind === "vendor" ? (a.input ?? []) : []),
        execute: async (input: Record<string, unknown>) => {
          const result = await deps.runAction(a.alias, input);
          toolCalls.push({ alias: a.alias, outcome: result.outcome });
          return toolResultText(result.outcome === "ok" ? result.body : { error: (result.body as { error?: unknown })?.error ?? "This lookup failed." });
        },
      }),
    ]),
  );

  let streamError: unknown = null;
  const result = streamText({
    model,
    system,
    messages,
    ...(toolActions.length ? { tools, stopWhen: stepCountIs(steps) } : {}),
    maxOutputTokens: DEMO_ASSISTANT_LIMITS.maxOutputTokens,
    onError: ({ error }) => {
      streamError = error;
    },
  });

  const finish = async (text: string, failed: boolean) => {
    let costUsd = reserve;
    let usage: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number } = {};
    try {
      const total = await result.totalUsage;
      usage = { inputTokens: total.inputTokens ?? 0, outputTokens: total.outputTokens ?? 0, cachedInputTokens: total.cachedInputTokens ?? 0 };
      const cost = deps.model ? null : computeTurnCost(usage, modelId, providerId);
      if (cost) costUsd = cost.usd;
      else if (deps.model) costUsd = 0.0001;
    } catch {
      // Usage unknown: the reservation stands (it was the worst case).
    }
    await prisma.demoEvent
      .update({ where: { id: eventId }, data: { outcome: failed ? "error" : "ok", reason: failed ? "model failed" : null, costUsd, latencyMs: Date.now() - started } })
      .catch(() => undefined);
    if (text) {
      await prisma.conversationMessage
        .create({
          data: {
            conversationId,
            role: "assistant",
            providerId,
            modelId,
            parts: [{ type: "text", text }] as unknown as Prisma.InputJsonValue,
            textCache: text,
            metadata: {
              cost: { usd: costUsd, priceVersion: PRICING_VERSION, estimated: true },
              usage,
              liveDemo: { demoId: demo.contentId, tools: toolCalls },
            } as unknown as Prisma.InputJsonValue,
          },
        })
        .catch(() => undefined);
    }
    await prisma.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } }).catch(() => undefined);
    if (failed) {
      logger.warn({ layer: "ai", event: "live-demos:assistant_failed", summary: "demo assistant reply failed", attrs: { demo_id: demo.contentId }, error: streamError });
    }
  };

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let text = "";
      try {
        for await (const chunk of result.textStream) {
          text += chunk;
          controller.enqueue(encoder.encode(chunk));
        }
      } catch (error) {
        streamError = streamError ?? error;
      }
      const failed = Boolean(streamError) || !text.trim();
      if (failed && !text) controller.enqueue(encoder.encode(ASSISTANT_RESTING_REPLY));
      await finish(text, failed);
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "X-DG-Conversation": conversationId },
  });
}
