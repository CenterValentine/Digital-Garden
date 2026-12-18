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
import { getContentTypeIcon, type ContentType, type TreeNode } from "./types";
import { documentIconFor, supportsCustomIcon } from "./document-icons";

export interface ContentIconFacts {
  contentType: string;
  customIcon?: string | null;
  iconColor?: string | null;
  /** A charter-marked note (new `charter` stamp or the legacy `playbook`). */
  charter?: boolean;
  treeNodeKind?: "content" | "peopleGroup" | "person";
  /** A file's own name/type: the document glyph comes from these. */
  fileName?: string | null;
  mimeType?: string | null;
  /** A drawing's engine ("excalidraw", "mermaid", "diagrams-net"). */
  vizEngine?: string | null;
  shortcut?: { targetId: string | null; targetDeleted: boolean; targetContentType: string | null };
}

/** The slice of a tree node the icon rules read. */
export function iconFactsOf(node: TreeNode): ContentIconFacts {
  return {
    contentType: node.contentType,
    customIcon: node.customIcon,
    iconColor: node.iconColor,
    charter: !!(node.note?.charter || node.note?.playbook),
    treeNodeKind: node.treeNodeKind,
    fileName: node.file?.fileName,
    mimeType: node.file?.mimeType,
    vizEngine: node.visualization?.engine,
    shortcut: node.shortcut
      ? {
          targetId: node.shortcut.targetId,
          targetDeleted: node.shortcut.targetDeleted,
          targetContentType: node.shortcut.targetContentType,
        }
      : undefined,
  };
}

/** Equal facts, equal key: lets a store skip a rewrite (and a re-render) when nothing changed. */
export function iconFactsKey(facts: ContentIconFacts): string {
  return JSON.stringify(facts);
}

type IconComponent = React.ComponentType<{ className?: string }>;
const lucide = (name: string): IconComponent | undefined =>
  (LucideIcons as unknown as Record<string, IconComponent | undefined>)[name];

// Components picked at render time are drawn with createElement: the React
// Compiler rejects `const Icon = pick(); <Icon />` inside a component.
const draw = (Icon: IconComponent, className: string) => createElement(Icon, { className });

const DEFAULT_TINT = "text-gray-600 dark:text-gray-400";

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
  const tint = (customizable && facts.iconColor) || DEFAULT_TINT;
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
