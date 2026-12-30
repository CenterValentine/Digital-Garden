/**
 * An item's description: the line that shows it, the field that edits it, and
 * the "+ Description" button beside a title. Nothing takes space while there
 * is no description.
 */

"use client";

import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { DESCRIPTION_MAX } from "@/lib/domain/content/description";
import { useContentDescriptionStore } from "@/state/content-description-store";

/** The item's description entry, loading it when the item comes on screen. */
function useDescription(contentId: string) {
  const load = useContentDescriptionStore((s) => s.load);
  useEffect(() => {
    void load(contentId);
  }, [contentId, load]);
  return useContentDescriptionStore((s) => s.byId[contentId]);
}

function DescriptionEditor({ contentId, initial }: { contentId: string; initial: string }) {
  const [draft, setDraft] = useState(initial);
  const save = useContentDescriptionStore((s) => s.save);
  const edit = useContentDescriptionStore((s) => s.edit);
  const ref = useRef<HTMLTextAreaElement>(null);
  const done = useRef(false);

  // As tall as its text, never more.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [draft]);

  useEffect(() => {
    const el = ref.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const finish = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (keep) void save(contentId, draft);
    edit(null);
  };

  return (
    <textarea
      ref={ref}
      rows={1}
      value={draft}
      maxLength={DESCRIPTION_MAX}
      aria-label="Description"
      placeholder="What this is, in a sentence or two"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          finish(true);
        }
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          finish(false);
        }
      }}
      className="w-full resize-none overflow-hidden border-b border-primary/40 bg-transparent text-sm leading-5 text-ink placeholder:text-ink-muted focus:border-primary focus:outline-none"
    />
  );
}

interface DescriptionTextProps {
  contentId: string;
  /** Which place this is, so only its own editor opens. */
  place: "title" | "overview";
  /** Lines shown before "…"; unset shows it all. */
  lines?: 1 | 2;
  className?: string;
}

/** The description, or nothing at all; click to edit. */
export function DescriptionText({ contentId, place, lines, className }: DescriptionTextProps) {
  const entry = useDescription(contentId);
  const key = `${place}:${contentId}`;
  const editing = useContentDescriptionStore((s) => s.editing === key);
  const edit = useContentDescriptionStore((s) => s.edit);

  if (!entry) return null;
  if (editing) {
    return (
      <div className={className}>
        <DescriptionEditor contentId={contentId} initial={entry.value ?? ""} />
      </div>
    );
  }
  if (!entry.value) return null;
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => edit(key)}
        title="Edit description"
        className={cn(
          "w-full cursor-text break-words text-left text-sm leading-5 text-ink-muted hover:text-ink",
          lines === 1 && "line-clamp-1",
          lines === 2 && "line-clamp-2"
        )}
      >
        {entry.value}
      </button>
    </div>
  );
}

interface AddDescriptionButtonProps {
  contentId: string;
  place: "title" | "overview";
  /** Runs first, while the title is being renamed. */
  onBeforeAdd?: () => void;
  className?: string;
}

export function AddDescriptionButton({
  contentId,
  place,
  onBeforeAdd,
  className,
}: AddDescriptionButtonProps) {
  const entry = useDescription(contentId);
  const key = `${place}:${contentId}`;
  const editing = useContentDescriptionStore((s) => s.editing === key);
  const edit = useContentDescriptionStore((s) => s.edit);

  if (!entry || entry.value || editing) return null;
  return (
    <button
      type="button"
      // Keeps the title field focused until the click lands.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        onBeforeAdd?.();
        edit(key);
      }}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-xs text-ink-muted hover:bg-wash-1 hover:text-ink",
        className
      )}
    >
      <Plus className="h-3.5 w-3.5" aria-hidden />
      Description
    </button>
  );
}
