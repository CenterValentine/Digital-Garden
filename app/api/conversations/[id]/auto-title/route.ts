/**
 * Auto-title endpoint — Session 4a extension.
 *
 * POST /api/conversations/[id]/auto-title
 *
 * Uses the `chat-title-generation` feature route (Session 3.6) to ask
 * a cheap model for a 3–5 word title from the conversation's first
 * exchange, then PATCHes the conversation. Idempotent: if a title is
 * already set, returns it without spending tokens.
 *
 * Response: { success: true, data: { title: string | null, skipped: boolean, reason?: string } }
 */

import { NextRequest, NextResponse } from "next/server";
import { generateText } from "ai";
import { requireAuth } from "@/lib/infrastructure/auth";
import { prisma } from "@/lib/database/client";
import {
  resolveFeatureRoute,
  executeWithFallback,
} from "@/lib/domain/ai/features";
import { resolveChatModelFromConnection } from "@/lib/domain/ai/providers/registry";
import { publishConversationEvent } from "@/lib/features/conversations/events";
import { logger, withRouteTrace, withSpan } from "@/lib/core/logger";

import { mentionsToPlainText } from "@/lib/domain/ai/mention-markup";
import { OWNER_CONVERSATION } from "@/lib/features/conversations/owner-scope";
import { scribeSummaryWriter } from "@/lib/domain/ai/scribe/included";

const ROUTE_PATH = "/api/conversations/[id]/auto-title";
const MAX_TITLE_CHARS = 80;
const FIRST_TURN_MESSAGE_LIMIT = 3;

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, context: RouteContext) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const session = await withSpan(
        { layer: "auth", name: "session" },
        { summary: "session lookup" },
        async () => requireAuth(),
      );
      const { id } = await context.params;

      const conv = await prisma.conversation.findFirst({
        where: { ...OWNER_CONVERSATION, id, ownerId: session.user.id, deletedAt: null },
        include: {
          messages: {
            where: { isHidden: false },
            orderBy: { createdAt: "asc" },
            take: FIRST_TURN_MESSAGE_LIMIT,
          },
        },
      });
      if (!conv) {
        return NextResponse.json(
          { success: false, error: "Conversation not found" },
          { status: 404 },
        );
      }

      // Already titled → return existing and short-circuit.
      if (conv.title && conv.title.trim().length > 0) {
        return NextResponse.json({
          success: true,
          data: { title: conv.title, skipped: true, reason: "already_titled" },
        });
      }

      // Need at least a user message to base a title on.
      const userMsgs = conv.messages.filter((m) => m.role === "user");
      if (userMsgs.length === 0) {
        return NextResponse.json({
          success: true,
          data: { title: null, skipped: true, reason: "no_messages" },
        });
      }

      // Deterministic fallback (T5): a concise title from the user's first
      // message, so a URL-opened or sidebar chat ALWAYS gets a meaningful
      // title without a manual rename — even when no `chat-title-generation`
      // route is configured or the model call fails.
      const fallbackTitle = buildFirstMessageTitle(extractText(userMsgs[0].parts));

      const finalize = async (title: string, source: "ai" | "first_message") => {
        await prisma.conversation.update({ where: { id }, data: { title } });
        // Keep the backing chat ContentNode's title in sync (file tree +
        // workspace tabs are ContentNode-driven) when archive-linked.
        if (conv.archivedToContentNodeId) {
          await prisma.contentNode.updateMany({
            where: { id: conv.archivedToContentNodeId, ownerId: session.user.id },
            data: { title },
          });
        }
        publishConversationEvent(session.user.id, {
          type: "conversation.updated",
          conversationId: id,
          title,
          at: new Date().toISOString(),
        });
        logger.info({
          layer: "ai",
          event: "conv.auto_title",
          summary: `auto-title set for ${id} (${source})`,
          attrs: { conversation_id: id, title_chars: title.length, source },
        });
        return NextResponse.json({
          success: true,
          data: { title, skipped: false, source },
        });
      };

      // Prefer an AI-generated title when a route is configured; fall back to
      // the deterministic first-message summary on ANY failure (no route
      // configured, model error, or empty response).
      let aiTitle = "";
      try {
        // A Scribe session is titled on Thinketh's key, never the user's (D13).
        const isScribe = conv.kind === "scribe";
        const scribeWriter = isScribe ? await scribeSummaryWriter() : undefined;
        const routes = isScribe
          ? []
          : await resolveFeatureRoute(session.user.id, "chat-title-generation");
        if (scribeWriter || routes.length > 0) {
          // Build a compact prompt from the first ~3 messages.
          const conversationText = conv.messages
            .map((m) => {
              const text = extractText(m.parts);
              if (!text) return null;
              return `${m.role === "user" ? "User" : "Assistant"}: ${text.slice(0, 500)}`;
            })
            .filter(Boolean)
            .join("\n\n");

          const systemPrompt =
            "You generate concise chat titles. Respond with ONLY a 3-5 word title in title case. No quotes, no punctuation, no markdown, no commentary.";

          const ask = async (model: Parameters<typeof generateText>[0]["model"]) => {
            const { text } = await generateText({
              model,
              messages: [
                { role: "system", content: systemPrompt },
                { role: "user", content: conversationText },
              ],
              maxOutputTokens: 30,
            });
            return text;
          };

          const generated = await withSpan(
            { layer: "ai", name: "auto_title" },
            { attrs: { conversation_id: id, route_count: routes.length } },
            async () =>
              scribeWriter
                ? ask(scribeWriter.model)
                : executeWithFallback({
                    featureId: "chat-title-generation",
                    routes,
                    attempt: async ({ route }) =>
                      ask(
                        await resolveChatModelFromConnection(
                          route.connection,
                          route.modelId,
                        ),
                      ),
                  }),
          );
          aiTitle = sanitizeTitle(generated);
        }
      } catch (aiError) {
        // No route, or a model/connection failure — fall through to the
        // deterministic fallback rather than leaving the chat untitled.
        logger.warn({
          layer: "ai",
          event: "auto_title:ai_unavailable",
          summary: `AI title unavailable for ${id} — using first-message fallback`,
          error: aiError,
        });
      }

      const title = aiTitle || fallbackTitle;
      if (!title) {
        return NextResponse.json({
          success: true,
          data: { title: null, skipped: true, reason: "no_content" },
        });
      }
      return finalize(title, aiTitle ? "ai" : "first_message");
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "Authentication required"
      ) {
        return NextResponse.json(
          { success: false, error: "Unauthorized" },
          { status: 401 },
        );
      }
      logger.error({
        layer: "ai",
        event: "auto_title:caught",
        summary: `POST ${ROUTE_PATH} caught — 500`,
        error,
      });
      return NextResponse.json(
        {
          success: false,
          error: "Auto-title failed",
          details: error instanceof Error ? error.message : "Unknown error",
        },
        { status: 500 },
      );
    }
  });
}

/**
 * Pull plain text out of a UIMessage parts array (JSON-stored). Mention
 * markup renders as `@Title` — both the model's prompt and the fallback title
 * would otherwise carry `@[Title](uuid)` (owner smoke 2026-10-09).
 */
function extractText(parts: unknown): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .filter(
      (p): p is { type: "text"; text: string } =>
        typeof p === "object" &&
        p !== null &&
        (p as { type?: string }).type === "text" &&
        typeof (p as { text?: string }).text === "string",
    )
    .map((p) => mentionsToPlainText(p.text))
    .join(" ")
    .trim();
}

/**
 * Clean up model output: strip wrapping quotes, trailing punctuation,
 * markdown emphasis markers, and enforce a length cap. Models love to
 * over-elaborate even when told not to.
 */
function sanitizeTitle(raw: string): string {
  let t = raw.trim();
  // Strip leading "Title:" / "Chat title:" prefixes if the model added them.
  t = t.replace(/^(chat\s+)?title\s*:?\s*/i, "");
  // Strip surrounding quotes / backticks / asterisks.
  t = t.replace(/^[`*"'“‘]+|[`*"'”’.,!?:;]+$/g, "");
  // Strip newlines — single-line title.
  t = t.split(/\r?\n/, 1)[0]?.trim() ?? "";
  // Length cap.
  if (t.length > MAX_TITLE_CHARS) {
    t = t.slice(0, MAX_TITLE_CHARS).trim();
  }
  return t;
}

const FALLBACK_TITLE_WORDS = 8;
const FALLBACK_TITLE_CHARS = 48;

/**
 * Deterministic first-message-summary title (T5). The AI title route is the
 * preferred source, but a URL-opened / quick chat must still get a meaningful
 * title with no AI config and no manual rename — so we distill the user's
 * first message: strip markdown lead-ins + quotes, keep the first handful of
 * words, cap the length, drop trailing punctuation, capitalize. Returns "" if
 * there's nothing titlable.
 */
function buildFirstMessageTitle(text: string): string {
  let t = text.replace(/\s+/g, " ").trim();
  t = t.replace(/^#{1,6}\s+/, "").replace(/^[-*+]\s+/, "");
  t = t.replace(/[`*"'“”‘’]/g, "").trim();
  if (!t) return "";
  let title = t.split(" ").slice(0, FALLBACK_TITLE_WORDS).join(" ");
  if (title.length > FALLBACK_TITLE_CHARS) {
    title = title.slice(0, FALLBACK_TITLE_CHARS).trim();
  }
  title = title.replace(/[.,!?:;]+$/, "").trim();
  if (!title) return "";
  return title.charAt(0).toUpperCase() + title.slice(1);
}
