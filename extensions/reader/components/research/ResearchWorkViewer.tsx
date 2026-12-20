"use client";

/**
 * The reader's viewer for a saved research node (RESEARCH-READER-PLAN.md
 * §7.2) — a link node with `resourceType: "research"`. It never scrapes the
 * landing page (publishers answer server fetchers with JavaScript
 * interstitials); it shows the Work we already know, and reads the open copy
 * on demand when there is one. The right sidebar's Work view shows the rest.
 *
 * Stored PDFs are file nodes and open in the file viewer; the shared PDF
 * reader with marks is the next slice.
 */

import { useEffect, useState } from "react";
import { AlertTriangle, BookOpen, ExternalLink, FlaskConical, Loader2 } from "lucide-react";
import { useContentSidebarClaims } from "@/lib/extensions/content-sidebar";
import { libraryLinks } from "@/lib/domain/research/institution";
import { useSettingsStore } from "@/state/settings-store";
import { READER_EXTENSION_ID } from "../../manifest";
import { researchApi } from "../../lib/research-api";
import { revealReaderSidebar } from "../../lib/sidebar";
import { useResearchStore } from "../../state/research-store";
import { authorLine, RETRACTION_LABELS, toneStyle, typeLabel, typeTone } from "./work-labels";
import { PdfReader } from "../pdf/PdfReader";
import { ReflowedPaper } from "./ReflowedPaper";

export function ResearchWorkViewer({ contentId }: { contentId: string }) {
  const node = useResearchStore((state) => state.openWorks[contentId] ?? null);
  const setOpenWork = useResearchStore((state) => state.setOpenWork);
  const institution = useSettingsStore((state) => state.research?.institution);
  const [error, setError] = useState<string | null>(null);
  // How the paper is being read here: its reflowed text, its open PDF copy, or not yet.
  const [reading, setReading] = useState<"text" | "pdf" | null>(null);

  // The right sidebar's Book tab shows this Work while it's open.
  useEffect(() => {
    const { claim, release } = useContentSidebarClaims.getState();
    claim(contentId, READER_EXTENSION_ID);
    return () => release(contentId, READER_EXTENSION_ID);
  }, [contentId]);

  // The viewer is keyed by content id, so a fresh mount starts with no error;
  // only the request's own outcome sets state here.
  useEffect(() => {
    let cancelled = false;
    researchApi
      .work(contentId)
      .then((dto) => {
        if (!cancelled) setOpenWork(contentId, dto);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load this work");
      });
    return () => {
      cancelled = true;
      setOpenWork(contentId, null);
    };
  }, [contentId, setOpenWork]);

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
        <AlertTriangle className="h-6 w-6 text-amber-500" />
        {error}
      </div>
    );
  }
  if (!node) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Opening…
      </div>
    );
  }

  const { work } = node;
  const tone = work.retraction ? "danger" : typeTone(work.type);
  const hasPdf = Boolean(node.copyUrl) && node.copyPolicy !== "link";
  const hasText = node.reflow.length > 0;
  const canReadHere = hasPdf || hasText;
  const authorNames = work.authors.map((author) => author.name);

  return (
    <div className="flex h-full flex-col" style={toneStyle(tone)}>
      <header className="border-b border-black/10 px-6 py-4 dark:border-white/10">
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--work-tone)]">
          {work.retraction ? RETRACTION_LABELS[work.retraction.status] : typeLabel(work.type)}
          {work.year !== null && <span className="ml-2 font-normal normal-case tracking-normal text-muted-foreground">{work.year}</span>}
        </p>
        <h1 className="font-serif text-xl font-semibold leading-snug">{work.title}</h1>
        {(work.authors.length > 0 || work.venue) && (
          <p className="mt-1 text-sm text-muted-foreground">{[authorLine(work, 6), work.venue].filter(Boolean).join(" · ")}</p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {canReadHere && (
            <button
              type="button"
              onClick={() => setReading((value) => (value ? null : hasText ? "text" : "pdf"))}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary-fill px-3 text-xs font-medium text-primary-foreground"
            >
              <BookOpen className="h-3.5 w-3.5" />
              {reading ? "Close" : "Read here"}
            </button>
          )}
          {reading && hasText && hasPdf && (
            <div className="inline-flex h-8 overflow-hidden rounded-md border border-black/10 text-xs dark:border-white/15">
              {(["text", "pdf"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setReading(mode)}
                  className={`px-2.5 ${reading === mode ? "bg-black/10 font-medium dark:bg-white/15" : "hover:bg-black/5 dark:hover:bg-white/10"}`}
                >
                  {mode === "text" ? "Text" : "PDF"}
                </button>
              ))}
            </div>
          )}
          {node.url && (
            <a
              href={node.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-black/10 px-3 text-xs hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open at the source
            </a>
          )}
          {/* Nothing readable here: the user's library may have it. */}
          {!hasText && !hasPdf &&
            libraryLinks(node.work, institution)
              .slice(0, 1)
              .map((link) => (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-black/10 px-3 text-xs hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {link.label}
                </a>
              ))}
          <button
            type="button"
            onClick={() => revealReaderSidebar(contentId)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-black/10 px-3 text-xs hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            Details
          </button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-auto">
        {reading === "text" ? (
          <ReflowedPaper
            contentId={contentId}
            title={work.title}
            authors={authorNames}
            onFallback={hasPdf ? () => setReading("pdf") : undefined}
            sourceUrl={node.url}
          />
        ) : reading === "pdf" && node.copyUrl ? (
          <PdfReader
            contentId={contentId}
            source={{ kind: "copy", url: node.copyUrl }}
            title={work.title}
            subtitle={`Open copy at ${new URL(node.copyUrl).hostname} — read on demand, never stored`}
          />
        ) : (
          <div className="mx-auto max-w-3xl space-y-6 px-6 py-6">
            {work.abstract ? (
              <section>
                <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Abstract</h2>
                <p className="whitespace-pre-line text-[15px] leading-relaxed">{work.abstract}</p>
              </section>
            ) : (
              <p className="text-sm text-muted-foreground">No abstract was available from the sources that described this work.</p>
            )}
            {!canReadHere && (
              <p className="rounded-md border border-black/10 p-3 text-xs text-muted-foreground dark:border-white/10">
                No free copy was found for this work, so it&apos;s saved as a link. Open it at the source, or through your
                library&apos;s access.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
