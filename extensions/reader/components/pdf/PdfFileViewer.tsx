"use client";

/**
 * A PDF file node in the reader (EREADER-PLAN R4 "PDF in the reader"). A
 * stored research paper shows its Work's title and authors; any other PDF
 * its file title. The browser's own viewer stays one click away (and is
 * remembered), for PDFs pdf.js renders poorly — forms, heavy annotations.
 */

import { useEffect, useState } from "react";
import { BookOpen } from "lucide-react";
import { PDFViewer } from "@/components/content/viewer/PDFViewer";
import { researchApi } from "../../lib/research-api";
import { useReaderPreferences } from "../../state/reader-store";
import { useResearchStore } from "../../state/research-store";
import { PdfReader } from "./PdfReader";
import { ReflowedPaper } from "../research/ReflowedPaper";

const FILE_SOURCE = { kind: "file" } as const;

export function PdfFileViewer({ contentId }: { contentId: string }) {
  const pdfViewer = useReaderPreferences((state) => state.pdfViewer);
  const setPdfViewer = useReaderPreferences((state) => state.setPdfViewer);
  const [heading, setHeading] = useState<{ title: string; subtitle: string | null; authors: string[]; reflow: boolean } | null>(null);
  // A stored paper with a reflowable version can be read as text too.
  const [textView, setTextView] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const node = await researchApi.work(contentId);
        if (!cancelled) {
          // The sidebar's About view shows the paper's Work details.
          useResearchStore.getState().setOpenWork(contentId, node);
          const authors = node.work.authors.map((author) => author.name);
          setHeading({
            authors,
            reflow: node.reflow.length > 0,
            title: node.work.title,
            subtitle: [authors.slice(0, 3).join(", ") + (authors.length > 3 ? " et al." : ""), node.work.venue, node.work.year]
              .filter(Boolean)
              .join(" · ") || null,
          });
        }
      } catch {
        // Not a research work — use the file's own title.
        const response = await fetch(`/api/content/content/${contentId}`, { credentials: "include" }).catch(() => null);
        const body = (await response?.json().catch(() => null)) as { data?: { title?: string } } | null;
        if (!cancelled) setHeading({ title: body?.data?.title ?? "PDF", subtitle: null, authors: [], reflow: false });
      }
    })();
    return () => {
      cancelled = true;
      useResearchStore.getState().setOpenWork(contentId, null);
    };
  }, [contentId]);

  const downloadUrl = `/api/content/content/${contentId}/download?stream=true`;

  if (pdfViewer === "browser") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center justify-between border-b border-black/10 px-3 py-1 text-xs dark:border-white/10">
          <span className="text-muted-foreground">The browser&apos;s PDF viewer — highlights and notes are off.</span>
          <button
            type="button"
            onClick={() => setPdfViewer("reader")}
            className="inline-flex items-center gap-1 rounded px-2 py-0.5 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <BookOpen className="h-3.5 w-3.5" /> Open in the reader
          </button>
        </div>
        <div className="min-h-0 flex-1">
          <PDFViewer
            downloadUrl={downloadUrl}
            fileName={`${heading?.title ?? "document"}.pdf`}
            title={heading?.title ?? "PDF"}
            onDownload={() => window.open(`/api/content/content/${contentId}/download`, "_blank")}
          />
        </div>
      </div>
    );
  }

  if (textView && heading?.reflow) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center justify-between border-b border-black/10 px-3 py-1 text-xs dark:border-white/10">
          <span className="text-muted-foreground">The paper&apos;s reflowed text — your highlights carry across both views.</span>
          <button type="button" onClick={() => setTextView(false)} className="rounded px-2 py-0.5 hover:bg-black/5 dark:hover:bg-white/10">
            Back to the PDF
          </button>
        </div>
        <div className="min-h-0 flex-1">
          <ReflowedPaper contentId={contentId} title={heading.title} authors={heading.authors} onFallback={() => setTextView(false)} />
        </div>
      </div>
    );
  }

  return (
    <PdfReader
      toolbarExtra={
        heading?.reflow ? (
          <button
            type="button"
            title="Read the reflowed text (themes, speed read, your highlights carry across)"
            onClick={() => setTextView(true)}
            className="rounded px-1.5 py-1 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
          >
            Text
          </button>
        ) : null
      }
      key={contentId}
      contentId={contentId}
      source={FILE_SOURCE}
      title={heading?.title ?? "PDF"}
      subtitle={heading?.subtitle}
      onBrowserViewer={() => setPdfViewer("browser")}
    />
  );
}
