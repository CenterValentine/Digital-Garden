/**
 * What readers see beyond the article itself: its introduction, and which of
 * the note's tags come along. No tag is public until it is picked.
 */

"use client";

import { useEffect, useId, useState } from "react";
import { cn } from "@/lib/core/utils";
import { INTRODUCTION_MAX } from "@/lib/domain/content/description";
import { fieldCls, helpCls, labelCls } from "../form-styles";

/** The names of the note's own tags. */
function useNoteTags(contentNodeId: string): string[] | null {
  const [tags, setTags] = useState<string[] | null>(null);
  useEffect(() => {
    let current = true;
    fetch(`/api/content/tags/content/${contentNodeId}`, { credentials: "include" })
      .then((res) => (res.ok ? (res.json() as Promise<{ name: string }[]>) : []))
      .catch(() => [] as { name: string }[])
      .then((list) => {
        if (current) setTags(list.map((tag) => tag.name));
      });
    return () => {
      current = false;
    };
  }, [contentNodeId]);
  return tags;
}

interface ArticleDetailFieldsProps {
  contentNodeId: string;
  /** Only articles have an introduction. */
  withIntroduction: boolean;
  introduction: string;
  onIntroduction: (value: string) => void;
  tags: string[];
  onTags: (value: string[]) => void;
}

export function ArticleDetailFields({
  contentNodeId,
  withIntroduction,
  introduction,
  onIntroduction,
  tags,
  onTags,
}: ArticleDetailFieldsProps) {
  const id = useId();
  const noteTags = useNoteTags(contentNodeId);
  // A tag already public stays choosable even if the note has since lost it.
  const offered = [...new Set([...(noteTags ?? []), ...tags])];

  return (
    <div className="space-y-4">
      {withIntroduction && (
        <div>
          <label htmlFor={`${id}-intro`} className={labelCls}>
            Introduction
          </label>
          <textarea
            id={`${id}-intro`}
            className={cn(fieldCls, "min-h-16 resize-y")}
            value={introduction}
            onChange={(e) => onIntroduction(e.target.value)}
            maxLength={INTRODUCTION_MAX}
            rows={2}
          />
          <p className={helpCls}>Readers see this under the title and in lists. Leave it empty for none.</p>
        </div>
      )}
      <div>
        <p id={`${id}-tags`} className={labelCls}>
          Tags readers see
        </p>
        {offered.length > 0 ? (
          <div role="group" aria-labelledby={`${id}-tags`} className="flex flex-wrap gap-1.5">
            {offered.map((tag) => {
              const on = tags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={on}
                  onClick={() => onTags(on ? tags.filter((t) => t !== tag) : [...tags, tag])}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    on
                      ? "border-transparent bg-primary-fill text-primary-foreground"
                      : "border-(--edge) text-ink-muted hover:bg-wash-1 hover:text-ink"
                  )}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        ) : null}
        <p className={helpCls}>
          {offered.length > 0
            ? "None show until you pick them."
            : noteTags === null
              ? "Loading the note's tags…"
              : "Tag the note to offer its tags here."}
        </p>
      </div>
    </div>
  );
}
