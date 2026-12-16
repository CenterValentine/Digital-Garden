"use client";

/**
 * Copy content ids to the clipboard — the ONE implementation behind every
 * "Copy ID" affordance (the toolbar's Copy menu, the file tree's context menu).
 *
 * Why this exists: other features ask the user to "paste its content id" (the
 * n8n workflow nodes, attach-artifact), and until now the only places an id
 * showed up were the address bar and the console. A UI affordance has to hand
 * over exactly the id, not a URL the user must pick apart.
 *
 * Only UUIDs are copied. `ContentNode.id` is a UUID, but the ids the UI
 * juggles also include things that are NOT content — an extension's virtual
 * tab (`reader:library`), a temp placeholder before the first save
 * (`temp-…`), a people-node (`person:…`). Handing one of those over as "the
 * id" would paste into a workflow and fail far from here, so they are dropped.
 */

import { toast } from "sonner";
import { isUuid } from "@/lib/domain/content/uuid";

/** The real content ids in `ids`, de-duplicated, in the order given. */
export function copyableContentIds(ids: readonly string[]): string[] {
  return [...new Set(ids.filter(isUuid))];
}

/**
 * Write the ids to the clipboard, one per line, and say so. Resolves true when
 * something was copied.
 *
 * Call this straight from the click handler: awaiting anything first can
 * expire the click's user activation, and the browser then refuses the write
 * (the side-chat copy-link bug, 2026-09).
 */
export async function copyContentIds(ids: readonly string[]): Promise<boolean> {
  const list = copyableContentIds(ids);
  if (list.length === 0) {
    toast.error("Nothing selected has an ID to copy");
    return false;
  }
  try {
    await navigator.clipboard.writeText(list.join("\n"));
    toast.success(list.length === 1 ? "ID copied" : `${list.length} IDs copied`);
    return true;
  } catch {
    toast.error("Couldn't copy to the clipboard");
    return false;
  }
}
