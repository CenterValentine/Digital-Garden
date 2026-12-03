/**
 * What each kind of content LOOKS like in the tree, and who may change it.
 *
 * Owner, 2026-12-02 (D3b): documents of any sort — uploaded files, code, HTML
 * — always show their own type icon, so the user can tell a Word file from a
 * note from a PDF at a glance. Custom icons are for what the user organises:
 * folders (newly, D3a), notes, databases, chats, bookmarks, workflows, goals.
 *
 * Before this, a Word document drew the same `FileText` glyph as a note, a
 * PowerPoint and a Markdown file fell to the generic file icon, and a custom
 * icon could hide what a .docx was. Each document kind now has its own glyph
 * AND tint (Office-like hues), and the tree shows the extension beside it.
 *
 * Pure: lucide icon NAMES, not components, so any surface can render them.
 */

import type { ContentType } from "./types";

/** Content types the user may give a custom icon (and icon colour). */
const CUSTOM_ICON_TYPES: ReadonlySet<string> = new Set<ContentType>([
  "folder",
  "note",
  "data",
  "chat",
  "external",
  "workflow",
  "hope",
]);

/**
 * Whether the user may pick an icon for this content. Never for documents
 * (files, code, HTML, templates), shortcuts (they borrow their target's icon)
 * or drawings (their engine icon says what opens).
 */
export function supportsCustomIcon(content: { contentType: string }): boolean {
  return CUSTOM_ICON_TYPES.has(content.contentType);
}

export interface DocumentIcon {
  /** A lucide-react export name. */
  icon: string;
  /** Tailwind text colour classes, light + dark. */
  tone: string;
}

const TONE = {
  word: "text-blue-600 dark:text-blue-400",
  sheet: "text-emerald-600 dark:text-emerald-400",
  slides: "text-orange-600 dark:text-orange-400",
  pdf: "text-red-600 dark:text-red-400",
  data: "text-amber-600 dark:text-amber-400",
  code: "text-sky-600 dark:text-sky-400",
  text: "text-slate-500 dark:text-slate-400",
  image: "text-violet-600 dark:text-violet-400",
  video: "text-pink-600 dark:text-pink-400",
  audio: "text-cyan-600 dark:text-cyan-400",
  archive: "text-stone-500 dark:text-stone-400",
  plain: "text-gray-600 dark:text-gray-400",
} as const;

const BY_EXTENSION: Record<string, DocumentIcon> = {
  doc: { icon: "FileType", tone: TONE.word },
  docx: { icon: "FileType", tone: TONE.word },
  odt: { icon: "FileType", tone: TONE.word },
  rtf: { icon: "FileType", tone: TONE.word },
  xls: { icon: "FileSpreadsheet", tone: TONE.sheet },
  xlsx: { icon: "FileSpreadsheet", tone: TONE.sheet },
  ods: { icon: "FileSpreadsheet", tone: TONE.sheet },
  csv: { icon: "FileSpreadsheet", tone: TONE.sheet },
  tsv: { icon: "FileSpreadsheet", tone: TONE.sheet },
  ppt: { icon: "Presentation", tone: TONE.slides },
  pptx: { icon: "Presentation", tone: TONE.slides },
  odp: { icon: "Presentation", tone: TONE.slides },
  key: { icon: "Presentation", tone: TONE.slides },
  pdf: { icon: "FileType2", tone: TONE.pdf },
  json: { icon: "Braces", tone: TONE.data },
  md: { icon: "FileCode", tone: TONE.text },
  markdown: { icon: "FileCode", tone: TONE.text },
  txt: { icon: "FileType2", tone: TONE.text },
  zip: { icon: "FileArchive", tone: TONE.archive },
  rar: { icon: "FileArchive", tone: TONE.archive },
  "7z": { icon: "FileArchive", tone: TONE.archive },
  gz: { icon: "FileArchive", tone: TONE.archive },
  tar: { icon: "FileArchive", tone: TONE.archive },
};

const CODE_EXTENSIONS = new Set([
  "js", "jsx", "ts", "tsx", "py", "rb", "go", "rs", "java", "kt", "swift", "c", "h", "cpp",
  "cs", "php", "sh", "zsh", "sql", "yaml", "yml", "toml", "xml", "css", "scss", "html", "vue",
]);

function extensionOf(fileName: string | null | undefined): string | null {
  if (!fileName) return null;
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : null;
}

/** The icon an uploaded file always shows, from its MIME type, then its extension. */
export function documentIconFor(file: { mimeType?: string | null; fileName?: string | null }): DocumentIcon {
  const mime = (file.mimeType ?? "").toLowerCase();
  if (mime.startsWith("image/")) return { icon: "FileImage", tone: TONE.image };
  if (mime.startsWith("video/")) return { icon: "FileVideo", tone: TONE.video };
  if (mime.startsWith("audio/")) return { icon: "FileAudio", tone: TONE.audio };
  if (mime === "application/pdf") return BY_EXTENSION.pdf;
  if (mime === "application/json") return BY_EXTENSION.json;
  if (mime.includes("wordprocessingml") || mime === "application/msword") return BY_EXTENSION.docx;
  if (mime.includes("spreadsheetml") || mime === "application/vnd.ms-excel" || mime === "text/csv") {
    return BY_EXTENSION.xlsx;
  }
  if (mime.includes("presentationml") || mime === "application/vnd.ms-powerpoint") return BY_EXTENSION.pptx;
  if (mime === "text/markdown") return BY_EXTENSION.md;
  if (/zip|x-rar|x-7z|gzip|x-tar/.test(mime)) return BY_EXTENSION.zip;

  const ext = extensionOf(file.fileName);
  if (ext && BY_EXTENSION[ext]) return BY_EXTENSION[ext];
  if (ext && CODE_EXTENSIONS.has(ext)) return { icon: "FileCode", tone: TONE.code };
  if (mime.startsWith("text/")) return BY_EXTENSION.txt;
  return { icon: "File", tone: TONE.plain };
}

/** The icon a folder's view used to choose, for the one-time backfill (D3a). */
export const LEGACY_VIEW_ICONS: Record<string, string> = {
  gallery: "lucide:Image",
  kanban: "lucide:Columns3",
  dashboard: "lucide:LayoutDashboard",
  canvas: "lucide:Network",
};
