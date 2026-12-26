"use client";

/**
 * A saved paper read as reflowed text (Europe PMC JATS / arXiv HTML) in the
 * reader's book view. The full text is fetched first; when the paper has none,
 * the caller's fallback (its PDF) is offered instead of an empty reader.
 */

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { AlertTriangle, Loader2 } from "lucide-react";
import type { FoliateBook } from "foliate-js/view.js";
import { researchApi } from "../../lib/research-api";

const BookReader = dynamic(() => import("../BookReader").then((module) => module.BookReader), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Opening the text…
    </div>
  ),
});

export function ReflowedPaper({
  contentId,
  title,
  authors,
  fallbackLabel,
  onFallback,
  sourceUrl,
}: {
  contentId: string;
  title: string;
  authors: string[];
  fallbackLabel?: string;
  onFallback?: () => void;
  /** The paper's own page: when neither text nor the PDF can be read here, the browser still can. */
  sourceUrl?: string | null;
}) {
  const [book, setBook] = useState<FoliateBook | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const fullText = await researchApi.fullText(contentId);
        const { buildSyntheticBook } = await import("../../lib/synthetic-book");
        if (!cancelled) setBook(buildSyntheticBook({ title: fullText.title || title, authors, sections: fullText.sections }));
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "No reflowable text for this paper");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authors, contentId, title]);

  if (error) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
        <AlertTriangle className="h-6 w-6 text-amber-500" />
        <p>{error}</p>
        {onFallback && (
          <button type="button" onClick={onFallback} className="rounded-md border border-black/10 px-3 py-1.5 text-xs hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10">
            {fallbackLabel ?? "Read the PDF instead"}
          </button>
        )}
        {sourceUrl && (
          <a
            href={sourceUrl}
            target="_blank"
            rel="noreferrer"
            className="text-xs underline underline-offset-2 hover:text-foreground"
          >
            Or open it at the source
          </a>
        )}
      </div>
    );
  }
  if (!book) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Fetching the full text…
      </div>
    );
  }
  return <BookReader key={contentId} contentId={contentId} source={{ title, authors, load: async () => book }} />;
}
