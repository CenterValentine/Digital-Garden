import "server-only";

/**
 * MCP tools for a published site's theme (PUBLISHED-THEMES-PLAN §8). Thin
 * wrappers: the grant is checked at registration, ownership and every rule in
 * lib/domain/publishing/themes/server, which the garden's chat calls too.
 */

import { logger } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import {
  themeCreate,
  themeImage,
  themePreview,
  themePublish,
  themeRead,
  themeWrite,
  type ThemeImageInput,
  type ThemeOpResult,
} from "@/lib/domain/publishing/themes/server/ai";
import type { ThemeWrite } from "@/lib/domain/publishing/themes/server/store";
import { imageBlock } from "../media";
import type { McpScope } from "../jurisdiction";
import { internalError, type McpToolResult } from "../results";

function toResult(outcome: ThemeOpResult): McpToolResult {
  return {
    content: [
      { type: "text", text: outcome.text },
      ...(outcome.images ?? []).map((image) => ({ type: "image" as const, data: image.data, mimeType: "image/jpeg" })),
    ],
    structuredContent: outcome.data,
    ...(outcome.refused ? { isError: true } : {}),
  };
}

async function guarded(tool: string, args: object, run: () => Promise<ThemeOpResult>): Promise<McpToolResult> {
  try {
    return toResult(await run());
  } catch (error) {
    logger.warn({ layer: "ai", event: `mcp:${tool}_caught`, summary: `${tool} failed`, error });
    return internalError(tool, error, Object.keys(args));
  }
}

export function readSiteTheme(scope: McpScope, input: { site?: string; themeId?: string; guide?: boolean }) {
  return guarded("garden_theme_read", input, () => themeRead(scope.userId, input));
}

export function createSiteTheme(scope: McpScope, origin: string, input: { site: string; name: string; copy: string }) {
  return guarded("garden_theme_create", input, () => themeCreate(scope.userId, input, origin));
}

export function writeSiteTheme(scope: McpScope, origin: string, input: ThemeWrite & { themeId: string }) {
  return guarded("garden_theme_write", input, () => themeWrite(scope.userId, input, origin));
}

export function addSiteThemeImage(scope: McpScope, origin: string, input: ThemeImageInput) {
  return guarded("garden_theme_image", input, () =>
    themeImage(scope.userId, input, origin, async (contentId) => {
      // The token's folders still bound which files can be copied onto a public site.
      const owned = await prisma.contentNode.findFirst({
        where: { id: contentId, ownerId: scope.userId, deletedAt: null, contentType: "file" },
        select: { id: true },
      });
      if (!owned || !(await scope.nodeInScope(contentId))) return null;
      const block = await imageBlock(scope.userId, contentId);
      return block ? Buffer.from(block.data, "base64") : null;
    })
  );
}

export function previewSiteTheme(
  scope: McpScope,
  origin: string,
  input: Parameters<typeof themePreview>[1]
) {
  return guarded("garden_theme_preview", input, () => themePreview(scope.userId, input, origin));
}

export function publishSiteTheme(scope: McpScope, origin: string, input: { themeId: string; revision: number }) {
  return guarded("garden_theme_publish", input, () => themePublish(scope.userId, input, origin));
}
