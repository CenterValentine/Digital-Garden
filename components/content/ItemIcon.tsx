"use client";

import { ContentIcon, type ContentIconFacts } from "@/lib/domain/content/content-icon";
import { useContentIconStore } from "@/state/content-icon-store";

/**
 * An item's icon in a menu that knows only its id and type (search results,
 * history, mentions, breadcrumbs): the SAME icon and tint the file tree draws.
 * The tree's published facts win when it has the item; otherwise what the menu
 * knows (type, charter flag, a file's name) is drawn by the same rules.
 */
export function ItemIcon({
  id,
  contentType,
  charter,
  fileName,
  isOpen,
  size = "h-4 w-4 shrink-0",
}: {
  id?: string | null;
  contentType: string;
  charter?: boolean;
  fileName?: string | null;
  isOpen?: boolean;
  size?: string;
}) {
  const entry = useContentIconStore((state) => (id ? state.byId[id] : undefined));
  const facts: ContentIconFacts = entry
    ? charter
      ? { ...entry.facts, charter: true }
      : entry.facts
    : { contentType, charter, fileName };
  return <ContentIcon facts={facts} isOpen={isOpen} size={size} />;
}
