"use client";

/**
 * ONE answer to "what does this content look like?" — the icon AND its colour —
 * for every surface that shows an item: the file tree and the tab strip (owner,
 * 2026-12-18: a tab must look exactly like its file in the tree, icon and tint).
 *
 * The rules (a document keeps its own glyph and tint, custom icons only where
 * `supportsCustomIcon` allows, a charter's scroll, a shortcut borrowing its
 * target's icon, a drawing's engine icon) used to live inline in `FileNode`;
 * the tab strip kept a second, type-only mapping, so a Word file was a plain
 * sheet in the tab and a blue "W" in the tree. They live here now.
 *
 * `ContentIconFacts` is the small slice of a tree node the rules read, so a
 * store (`state/content-icon-store.ts`) can keep it for every node the tree has
 * loaded without holding whole nodes.
 */

import { createElement } from "react";
import * as LucideIcons from "lucide-react";
import { getContentTypeIcon, type ContentType } from "./types";
import { documentIconFor, supportsCustomIcon } from "./document-icons";
import type { ContentIconFacts } from "./content-icon-facts";

// The facts live in a pure module so non-React code can use them; re-exported
// here so there is one place to import "an item's icon" from.
export { iconFactsOf, iconFactsKey } from "./content-icon-facts";
export type { ContentIconFacts, IconSource } from "./content-icon-facts";

type IconComponent = React.ComponentType<{ className?: string }>;
const lucide = (name: string): IconComponent | undefined =>
  (LucideIcons as unknown as Record<string, IconComponent | undefined>)[name];

// Components picked at render time are drawn with createElement: the React
// Compiler rejects `const Icon = pick(); <Icon />` inside a component.
const draw = (Icon: IconComponent, className: string) => createElement(Icon, { className });

const DEFAULT_TINT = "text-gray-600 dark:text-gray-400";
/** Folders are gold everywhere (the pickers always drew them so; the tree now does too). */
export const FOLDER_TINT = "text-yellow-500/80";
/** Databases have their own colour (the chat menu already drew them teal). */
export const DATA_TINT = "text-teal-600 dark:text-teal-400";
/** Notes and chats each have their own colour too (the tree's palette: see document-icons.ts TONE for the documents'). Notes wear the brand gold token (`--gold-primary`, a muted tan), since a note is the product; folders keep the brighter yellow so the two stay apart. */
export const NOTE_TINT = "text-gold-dark dark:text-gold-primary";
export const CHAT_TINT = "text-lime-600 dark:text-lime-400";
const BASE_TINT: Record<string, string> = {
  folder: FOLDER_TINT,
  data: DATA_TINT,
  note: NOTE_TINT,
  chat: CHAT_TINT,
};

/**
 * The colour an item of this type wears when nothing more specific is known: all a
 * surface needs to paint the right colour BEFORE the tree has told it about the item
 * (a workspace tab on a cold load), so the colour never arrives after the glyph.
 */
export function baseTintFor(contentType: string | null): string {
  return (contentType && BASE_TINT[contentType]) || DEFAULT_TINT;
}

export function ContentIcon({
  facts,
  isOpen = false,
  size = "h-4 w-4",
}: {
  facts: ContentIconFacts;
  /** An open folder draws its open glyph. */
  isOpen?: boolean;
  size?: string;
}) {
  // A custom icon or colour applies only where the user may set one
  // (document-icons.ts, owner D3b): a document always looks like itself, even
  // if an icon was stored on it before the rule.
  const customizable = supportsCustomIcon(facts);
  const tint = (customizable && facts.iconColor) || BASE_TINT[facts.contentType] || DEFAULT_TINT;
  const cls = `${size} ${tint}`;

  // A shortcut has no content of its own, so it borrows the target's icon — the
  // corner arrow marks it as a pointer. Broken splits two ways (trashed heals on
  // restore, purged never will); both are computed live from the target's row.
  const shortcut = facts.contentType === "shortcut" ? facts.shortcut : undefined;
  const broken = shortcut !== undefined && (!shortcut.targetId || shortcut.targetDeleted);
  if (shortcut && !broken && shortcut.targetContentType) {
    const Target = lucide(getContentTypeIcon(shortcut.targetContentType as ContentType));
    if (Target) return draw(Target, cls);
  }
  if (broken) return <LucideIcons.Unlink className={`${size} text-gray-400 dark:text-gray-600`} />;

  if (customizable && facts.customIcon) {
    if (facts.customIcon.startsWith("emoji:")) {
      return <span className="text-base">{facts.customIcon.replace("emoji:", "")}</span>;
    }
    if (facts.customIcon.startsWith("lucide:")) {
      const Custom = lucide(facts.customIcon.replace("lucide:", ""));
      if (Custom) return draw(Custom, cls);
    }
  }

  // Charter (D6 "all distinct", P0a): a full icon swap — ScrollText, indigo —
  // that an explicit custom icon above still beats.
  if (facts.charter) return <LucideIcons.ScrollText className={`${size} text-indigo-500 dark:text-indigo-400`} />;

  if (facts.contentType === "folder") {
    if (facts.treeNodeKind === "peopleGroup") {
      return draw(isOpen ? LucideIcons.FolderOpen : LucideIcons.Users, `${size} text-gold-primary`);
    }
    if (facts.treeNodeKind === "person") return <LucideIcons.User className={`${size} text-blue-500`} />;
    // A folder's icon is its own (owner D3a): a custom icon or the folder glyph.
    return draw(isOpen ? LucideIcons.FolderOpen : LucideIcons.Folder, cls);
  }

  switch (facts.contentType) {
    case "note":
      return <LucideIcons.FileText className={cls} />;
    case "file": {
      // Every document kind has its own glyph and tint (document-icons.ts).
      const doc = documentIconFor({ mimeType: facts.mimeType, fileName: facts.fileName });
      return draw(lucide(doc.icon) ?? LucideIcons.File, `${size} ${doc.tone}`);
    }
    case "html":
    case "template":
      return <LucideIcons.FileCode className={cls} />;
    case "code":
      return <LucideIcons.Code className={cls} />;
    case "external":
      return <LucideIcons.ExternalLink className={cls} />;
    case "chat":
      return <LucideIcons.MessageCircle className={cls} />;
    case "data":
      return <LucideIcons.Table className={cls} />;
    case "workflow":
      return <LucideIcons.GitBranch className={cls} />;
    case "demo":
      return <LucideIcons.Globe className={cls} />;
    case "env":
      return <LucideIcons.KeyRound className={cls} />;
    case "hope":
      return <LucideIcons.Target className={cls} />;
    case "visualization":
      switch (facts.vizEngine) {
        case "diagrams-net":
          return <LucideIcons.Network className={cls} />;
        case "excalidraw":
          return <LucideIcons.Pencil className={cls} />;
        case "mermaid":
          return <LucideIcons.GitBranch className={cls} />;
        default:
          return <LucideIcons.BarChart3 className={cls} />;
      }
    default:
      return <LucideIcons.File className={cls} />;
  }
}
