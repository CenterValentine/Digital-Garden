"use client";

import { createElement } from "react";
import { ScrollText } from "lucide-react";
import { ContentIcon, baseTintFor } from "@/lib/domain/content/content-icon";
import { useContentIconStore } from "@/state/content-icon-store";
import { getTabIcon } from "./tab-icons";

const SIZE = "h-3.5 w-3.5 shrink-0";

/**
 * A tab's icon: the SAME icon and tint the file tree draws for the item (owner,
 * 2026-12-18), taken from the facts the tree published (`content-icon-store`).
 * Until the tree has the item — a scoped tree, a tab for something outside the
 * view — a file still gets its document glyph from the name its tab carries
 * (a tab's title keeps the extension), and anything else the content-type icon in
 * the content type's own colour (`baseTintFor`), so no tab is ever drawn grey and
 * recoloured later. What the fallback can't know (a custom icon or colour, a
 * charter) comes from the store, which remembers it across reloads.
 */
export function TabIcon({
  contentId,
  contentType,
  title,
  charter,
}: {
  contentId: string;
  contentType: string | null;
  title: string;
  /** From the strip's own charter set; wins over the tree's flag when true. */
  charter: boolean;
}) {
  const entry = useContentIconStore((state) => state.byId[contentId]);
  if (entry) {
    return <ContentIcon size={SIZE} facts={charter ? { ...entry.facts, charter: true } : entry.facts} />;
  }
  if (contentType === "file") {
    return <ContentIcon size={SIZE} facts={{ contentType: "file", fileName: title, charter }} />;
  }
  // createElement: the React Compiler rejects `const Icon = pick(); <Icon />` in a component.
  return createElement(charter ? ScrollText : getTabIcon(contentType), {
    className: `${SIZE} ${charter ? "text-indigo-500 dark:text-indigo-400" : baseTintFor(contentType)}`,
    "aria-hidden": true,
  });
}
