"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Bookmark, FileText, Highlighter, ListPlus, NotebookPen, Send, Trash2, Underline } from "lucide-react";
import { syncTreeQuietly } from "@/lib/features/content/tree-optimistic";
import { useContentStore } from "@/state/content-store";
import {
  READER_HIGHLIGHT_COLORS,
  READ_ONLY_ANNOTATION_SOURCES,
  type ReaderAnnotationDto,
} from "@/lib/domain/reader/types";
import { readerApi } from "../lib/api";
import { MARK_SWATCH, markValue, parseMark, type MarkStyle } from "../lib/marks";


interface AnnotationsPanelProps {
  annotations: ReaderAnnotationDto[];
  onGo: (annotation: ReaderAnnotationDto) => void;
  onDelete: (annotation: ReaderAnnotationDto) => void;
  onUpdate: (annotation: ReaderAnnotationDto, input: { color?: string; body?: string | null }) => void;
  onSent: (annotation: ReaderAnnotationDto) => void;
  /** Hide the "Highlights & notes" title (the host already labels it). */
  hideTitle?: boolean;
  className?: string;
}

function position(annotation: ReaderAnnotationDto): number {
  return annotation.locator.locations.totalProgression ?? Number.POSITIVE_INFINITY;
}

const SOURCE_LABEL: Record<string, string> = {
  kindle: "Kindle",
  readwise: "Readwise",
  hypothesis: "Hypothesis",
  zotero: "Zotero · read-only",
};

/** Mirrored from another system (Zotero): shown and anchored here, edited there. */
function readOnly(annotation: ReaderAnnotationDto): boolean {
  return (READ_ONLY_ANNOTATION_SOURCES as readonly string[]).includes(annotation.source);
}

export function AnnotationsPanel({
  annotations,
  onGo,
  onDelete,
  onUpdate,
  onSent,
  hideTitle,
  className,
}: AnnotationsPanelProps) {
  // Color (or "bookmark") filter, combinable with a mark-style filter.
  const [filter, setFilter] = useState<string | null>(null);
  const [styleFilter, setStyleFilter] = useState<MarkStyle | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState<string | null>(null);

  const sorted = useMemo(
    () =>
      [...annotations]
        .filter((annotation) => {
          if (filter === "bookmark") return annotation.kind === "bookmark";
          if (!filter && !styleFilter) return true;
          if (annotation.kind === "bookmark") return false;
          const mark = parseMark(annotation.color);
          return (!filter || mark.color === filter) && (!styleFilter || mark.style === styleFilter);
        })
        .sort((a, b) => position(a) - position(b)),
    [annotations, filter, styleFilter]
  );

  const claim = async (annotation: ReaderAnnotationDto) => {
    setSending(annotation.id);
    try {
      const result = await readerApi.sendToClaims(annotation.id);
      syncTreeQuietly();
      const where = result.folderTitle ? `Claims in “${result.folderTitle}”` : "Claims";
      toast.success(result.status === "updated" ? `Updated in ${where}` : result.tableCreated ? `Started ${where}` : `Added to ${where}`, {
        action: {
          label: "Open",
          onClick: () => useContentStore.getState().setSelectedContentId(result.tableId, { contentType: "data", pin: true }),
        },
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't add the claim");
    } finally {
      setSending(null);
    }
  };

  const send = async (annotation: ReaderAnnotationDto) => {
    setSending(annotation.id);
    try {
      const result = await readerApi.sendToNote(annotation.id);
      onSent({ ...annotation, noteContentId: result.noteContentId });
      syncTreeQuietly();
      toast.success(result.created ? "Created your notes for this book" : "Added to your notes", {
        action: {
          label: "Open",
          onClick: () =>
            useContentStore.getState().setSelectedContentId(result.noteContentId, {
              contentType: "note",
              pin: true,
            }),
        },
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not send to note");
    } finally {
      setSending(null);
    }
  };

  return (
    <div className={`flex min-h-0 flex-col ${className ?? "h-full"}`}>
      <div className="flex items-center gap-1 border-b border-black/10 p-2 dark:border-white/10">
        <span className="mr-auto text-xs font-semibold">{hideTitle ? "" : "Highlights & notes"}</span>
        <button
          type="button"
          onClick={() => {
            setFilter(null);
            setStyleFilter(null);
          }}
          className={`rounded px-1.5 text-[11px] ${filter === null && styleFilter === null ? "bg-black/10 dark:bg-white/10" : ""}`}
        >
          All
        </button>
        {(
          [
            ["highlight", "Highlights only", Highlighter],
            ["underline", "Underlines only", Underline],
          ] as const
        ).map(([style, label, Icon]) => (
          <button
            key={style}
            type="button"
            title={label}
            aria-pressed={styleFilter === style}
            onClick={() => {
              setStyleFilter(styleFilter === style ? null : style);
              if (filter === "bookmark") setFilter(null);
            }}
            className={`rounded p-0.5 ${styleFilter === style ? "bg-black/10 dark:bg-white/10" : ""}`}
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        ))}
        {READER_HIGHLIGHT_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            title={color}
            onClick={() => setFilter(filter === color ? null : color)}
            className={`h-3.5 w-3.5 rounded-full border ${filter === color ? "border-foreground" : "border-transparent"}`}
            style={{ background: MARK_SWATCH[color] }}
          />
        ))}
        <button type="button" title="Bookmarks" onClick={() => {
          setFilter(filter === "bookmark" ? null : "bookmark");
          setStyleFilter(null);
        }} className={`rounded p-0.5 ${filter === "bookmark" ? "bg-black/10 dark:bg-white/10" : ""}`}>
          <Bookmark className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex-1 space-y-2 overflow-auto p-2">
        {sorted.length === 0 && (
          <p className="p-2 text-xs text-muted-foreground">
            Select text in the book to highlight it or add a note.
          </p>
        )}
        {sorted.map((annotation) => (
          <div key={annotation.id} className="group rounded-md border border-black/10 p-2 text-xs dark:border-white/10">
            <button type="button" onClick={() => onGo(annotation)} className="block w-full text-left">
              {annotation.kind === "bookmark" ? (
                <span className="flex items-center gap-1 font-medium">
                  <Bookmark className="h-3.5 w-3.5" /> {annotation.locator.label ?? "Bookmark"}
                </span>
              ) : (
                <MarkQuote value={annotation.color} text={annotation.locator.text?.highlight} />
              )}
            </button>
            {editing === annotation.id ? (
              <form
                className="mt-1 space-y-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  onUpdate(annotation, { body: draft.trim() || null });
                  setEditing(null);
                }}
              >
                <textarea autoFocus rows={3} value={draft} onChange={(event) => setDraft(event.target.value)} className="w-full resize-none rounded border border-black/10 bg-transparent p-1 dark:border-white/10" />
                <div className="flex justify-end gap-1">
                  <button type="button" onClick={() => setEditing(null)} className="px-1 text-muted-foreground">Cancel</button>
                  <button type="submit" className="rounded bg-primary-fill px-2 text-primary-foreground">Save</button>
                </div>
              </form>
            ) : (
              annotation.body && <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{annotation.body}</p>
            )}
            <div className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
              <span className="mr-auto truncate">
                {annotation.locator.label ?? ""}
                {annotation.source !== "reader" ? ` · ${SOURCE_LABEL[annotation.source] ?? annotation.source}` : ""}
              </span>
              {!readOnly(annotation) && annotation.kind !== "bookmark" &&
                READER_HIGHLIGHT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    title={`Recolor ${color}`}
                    onClick={() => onUpdate(annotation, { color: markValue(parseMark(annotation.color).style, color) })}
                    className="hidden h-2.5 w-2.5 rounded-full group-hover:inline-block"
                    style={{ background: MARK_SWATCH[color] }}
                  />
                ))}
              {!readOnly(annotation) && (
              <button
                type="button"
                title="Edit note"
                onClick={() => {
                  setEditing(annotation.id);
                  setDraft(annotation.body ?? "");
                }}
                className="rounded p-0.5 hover:text-foreground"
              >
                <NotebookPen className="h-3 w-3" />
              </button>
              )}
              {annotation.kind !== "bookmark" && (
                <button
                  type="button"
                  title={annotation.noteContentId ? "Send again to your notes" : "Send to your notes for this book"}
                  disabled={sending === annotation.id}
                  onClick={() => void send(annotation)}
                  className="rounded p-0.5 hover:text-foreground"
                >
                  {annotation.noteContentId ? <FileText className="h-3 w-3 text-primary" /> : <Send className="h-3 w-3" />}
                </button>
              )}
              {annotation.kind !== "bookmark" && annotation.targetKey.startsWith("content:") && (
                <button
                  type="button"
                  title="Add to Claims — a row in the Claims table beside this book or paper"
                  disabled={sending === annotation.id}
                  onClick={() => void claim(annotation)}
                  className="rounded p-0.5 hover:text-foreground"
                >
                  <ListPlus className="h-3 w-3" />
                </button>
              )}
              {!readOnly(annotation) && (
                <button type="button" title="Delete" onClick={() => onDelete(annotation)} className="rounded p-0.5 hover:text-red-500">
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** The quoted passage, marked the way it is in the book (bar for highlights, underline for underlines). */
function MarkQuote({ value, text }: { value: string | null; text?: string }) {
  const { style, color } = parseMark(value);
  if (style === "underline") {
    return (
      <span className="line-clamp-4 pl-2">
        <span
          className="underline decoration-2 underline-offset-4"
          style={{ textDecorationColor: MARK_SWATCH[color] }}
        >
          {text}
        </span>
      </span>
    );
  }
  return (
    <span className="line-clamp-4 border-l-2 pl-2" style={{ borderColor: MARK_SWATCH[color] }}>
      {text}
    </span>
  );
}
