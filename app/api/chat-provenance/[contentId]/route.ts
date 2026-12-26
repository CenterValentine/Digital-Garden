/**
 * Chat provenance API (CHAT-PROVENANCE-PLAN, P4-2)
 *
 * GET    /api/chat-provenance/[contentId]        → the signed-in user's chats for this item
 * DELETE /api/chat-provenance/[contentId]?id=…   → clear one (or all, with no id)
 *
 * This is the ONLY door to the chat-link table, and it is the owner's: every
 * read and every clear is keyed by the signed-in user, so a collaborator who
 * opens the same note gets an empty list. It is deliberately NOT part of the
 * content API (`app/api/content/**`): that API feeds published pages, shares and
 * exports, and `pnpm chat-provenance:check` fails the build if any of them can
 * reach this code.
 *
 * With the admin switch off (`chatProvenance.show`) the table is not read at
 * all: the answer is "off", with no links, so the browser never receives data
 * the owner has not chosen to see.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { logger, withRouteTrace } from "@/lib/core/logger";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { clearChatLinks, listChatLinks } from "@/lib/domain/chat-provenance/store";

const ROUTE_PATH = "/api/chat-provenance/[contentId]";
/** Per-user data: never cached by the browser or a proxy. */
const PRIVATE = { "Cache-Control": "private, no-store" } as const;

type Params = Promise<{ contentId: string }>;

function failure(error: unknown): NextResponse {
  const message = error instanceof Error ? error.message : "";
  const isAuthError = message === "Authentication required";
  if (!isAuthError) {
    logger.error({
      layer: "ai",
      event: "chat_provenance:route_failed",
      summary: "chat provenance request failed — 500",
      attrs: { errorName: error instanceof Error ? error.name : "unknown" },
    });
  }
  return NextResponse.json(
    {
      success: false,
      error: {
        code: isAuthError ? "AUTHENTICATION_REQUIRED" : "SERVER_ERROR",
        message: isAuthError ? "Authentication required" : "Something went wrong",
      },
    },
    { status: isAuthError ? 401 : 500, headers: PRIVATE },
  );
}

export async function GET(request: NextRequest, { params }: { params: Params }) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const session = await requireAuth();
      const { contentId } = await params;
      if (!(await getPlatformSetting("chatProvenance.show"))) {
        return NextResponse.json({ success: true, data: { enabled: false, links: [] } }, { headers: PRIVATE });
      }
      const links = await listChatLinks({ userId: session.user.id, contentId });
      return NextResponse.json({ success: true, data: { enabled: true, links } }, { headers: PRIVATE });
    } catch (error) {
      return failure(error);
    }
  });
}

export async function DELETE(request: NextRequest, { params }: { params: Params }) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const session = await requireAuth();
      const { contentId } = await params;
      const id = request.nextUrl.searchParams.get("id") ?? undefined;
      const cleared = await clearChatLinks({ userId: session.user.id, contentId, id });
      return NextResponse.json({ success: true, data: { cleared } }, { headers: PRIVATE });
    } catch (error) {
      return failure(error);
    }
  });
}
