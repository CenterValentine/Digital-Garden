import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/database/client";
import { resolveContentAccess } from "@/lib/domain/collaboration/access";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { folderSourceContentIds } from "@/lib/domain/flashcards/folder-scope";

export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth();
    const { searchParams } = new URL(request.url);
    const sourceContentId = searchParams.get("sourceContentId");
    // Cards made on or under a folder: the same scope the list route reviews
    // (`sourceFolderId`), so "N cards" and the session it opens always agree.
    const sourceFolderId = searchParams.get("sourceFolderId");
    const scopeId = sourceFolderId ?? sourceContentId;

    if (!scopeId) {
      return NextResponse.json({
        success: true,
        data: { count: 0 },
      });
    }

    await resolveContentAccess(prisma, {
      contentId: scopeId,
      userId: session.user.id,
      require: "view",
    });

    // A folder counts every card made from it or anything beneath it; a
    // single item counts the cards made from just that item.
    const sourceWhere = sourceFolderId
      ? { in: await folderSourceContentIds(sourceFolderId) }
      : sourceContentId;

    const count = await prisma.flashcard.count({
      where: {
        ownerId: session.user.id,
        sourceContentId: sourceWhere,
        // Sprint 6: was `reviewStatus: { not: "archived" }`. The legacy
        // reviewStatus column is gone post-Migration-C; we use the
        // FSRS state enum, which has the same "archived" value.
        state: { not: "archived" },
        deletedAt: null,
      },
    });

    return NextResponse.json({
      success: true,
      data: { count },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to count flashcards";
    const status = message.includes("Authentication") ? 401 : 500;
    return NextResponse.json(
      { success: false, error: { code: "SERVER_ERROR", message } },
      { status }
    );
  }
}
