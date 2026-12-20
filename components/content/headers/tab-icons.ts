import {
  ArrowUpRight,
  BarChart3,
  ExternalLink,
  File,
  FileCode,
  FileText,
  Folder,
  GitBranch,
  MessageCircle,
  MessagesSquare,
  Table,
  Target,
  BookOpen,
  Globe,
  KeyRound,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * Canonical content-type → icon mapping for workspace tabs.
 *
 * The workspace tab-filter affordances render from it, and it is the
 * fallback for a tab whose item the file tree has not loaded. What a tab
 * normally shows is the item's own icon, the same as the tree
 * (TabIcon.tsx, lib/domain/content/content-icon.tsx).
 */
export function getTabIcon(contentType: string | null): LucideIcon {
  switch (contentType) {
    case "note":
    case "page-template":
      return FileText;
    case "folder":
      return Folder;
    case "code":
    case "html":
      return FileCode;
    case "external":
      return ExternalLink;
    case "chat":
      return MessageCircle;
    case "dm-thread":
      return MessagesSquare;
    case "data":
      return Table;
    case "visualization":
      return BarChart3;
    case "hope":
      return Target;
    case "workflow":
      return GitBranch;
    case "demo":
      return Globe;
    case "env":
      return KeyRound;
    case "shortcut":
      return ArrowUpRight;
    // The reader's virtual tabs (Library, Research, a scripture collection).
    case "reader":
      return BookOpen;
    default:
      return File;
  }
}

/**
 * Stable key for the icon a content type renders with. Content types that
 * share an icon (note/page-template, code/html) share a key, so the filter
 * bar shows one affordance per visually distinct icon — grouping follows
 * the mapping above automatically if it ever changes.
 */
export function getTabIconGroupKey(contentType: string | null): string {
  return getTabIcon(contentType).displayName ?? "file";
}
