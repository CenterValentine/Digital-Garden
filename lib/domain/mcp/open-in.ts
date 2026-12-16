import "server-only";

/**
 * The person's "Open garden links in" (Settings → Links & Desktop), read for an
 * MCP result's link. One small settings read, and only by results that carry a
 * link. A failed read is never a failed tool: the link falls back to the default
 * (`resolveOpenIn`), because a note that was written must still report success.
 */

import { logger } from "@/lib/core/logger";
import { resolveOpenIn, type OpenInPreference } from "@/lib/domain/content/open-link-preferences";
import { getUserSettings } from "@/lib/features/settings/operations";

export async function openInFor(userId: string): Promise<OpenInPreference> {
  try {
    const settings = await getUserSettings(userId);
    return resolveOpenIn(settings.links?.openIn, null);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:open_in_unreadable", summary: "could not read the open-link choice; using the default", error });
    return resolveOpenIn(null, null);
  }
}
