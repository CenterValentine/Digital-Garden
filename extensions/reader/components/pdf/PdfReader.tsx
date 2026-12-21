"use client";

/**
 * The reader's PDF view (RESEARCH-READER-PLAN.md §9.2; EREADER-PLAN R4 "PDF
 * in the reader"). One viewer for every PDF the reader opens: a stored paper,
 * a paper's open copy read on demand, a PDF book.
 *
 * pdf.js renders each page to a canvas with its text layer on top (so text
 * selects natively); pages render lazily as they near the viewport. Marks use
 * the same annotation store as books (`content:<id>`): a mark's locator is
 * the page + character offsets in that page's text layer, with the quote and
 * its context as the fallback — re-found by `anchoring.ts` when the offsets no
 * longer match (another copy of the same paper, an import that only knew the
 * text). Notes, contents (the PDF outline), search and display live in the
 * right sidebar's Book tab, as for books.
 */

import "./pdf-reader.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Bookmark, ExternalLink, List, Loader2, Minus, NotebookPen, Plus, Search, Undo2 } from "lucide-react";
import { contentTargetKey, type ReaderAnnotationDto, type ReaderHighlightColor, type ReaderLocator } from "@/lib/domain/reader/types";
import { matchQuote, quoteSelectorForOffsets } from "@/lib/domain/reader/anchoring";
import { registerSpeedReaderPagedSource } from "@/extensions/speed-reader/events";
import { useContentAnchorStore } from "@/state/content-anchor-store";
import { ANNOTATION_ANCHOR_KIND } from "../../lib/link-anchors";
import { ReaderApiError, readerApi } from "../../lib/api";
import { markPaint, markValue, parseMark, type MarkStyle } from "../../lib/marks";
import { revealReaderSidebar } from "../../lib/sidebar";
import { useReaderPreferences, useReaderSession, type ReaderSearchCapability, type ReaderSearchHit, type ReaderTocItem } from "../../state/reader-store";
import { askAiAboutSelection } from "../../lib/ask-ai";
import { MarkPopover } from "../MarkPopover";
import { loadPdfjs, type PdfDocument, type PdfPage } from "./pdfjs";

export type PdfSource =
  /** A file node in the user's storage. */
  | { kind: "file" }
  /** An open copy read on demand — never stored (`/api/reader/research/copy`). */
  | { kind: "copy"; url: string };

interface PageInfo {
  width: number;
  height: number;
}

interface PageText {
  text: string;
  /** Text-layer root, for ranges (present once the page has rendered). */
  root: HTMLElement | null;
}

interface PdfSelection {
  page: number;
  start: number;
  end: number;
  text: string;
  before: string;
  after: string;
  x: number;
  y: number;
}

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;
const RENDER_MARGIN_PX = 900;

function clampZoom(value: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(value * 100) / 100));
}

export function PdfReader({
  contentId,
  source,
  title,
  subtitle,
  onBrowserViewer,
  toolbarExtra,
}: {
  contentId: string;
  source: PdfSource;
  title: string;
  subtitle?: string | null;
  /** Switch this file to the browser's own PDF viewer (no marks). */
  onBrowserViewer?: () => void;
  /** A caller's own toolbar control (the stored paper's "Text" view). */
  toolbarExtra?: React.ReactNode;
}) {
  const targetKey = contentTargetKey(contentId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const docRef = useRef<PdfDocument | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const pageText = useRef<Map<number, PageText>>(new Map());
  const rendered = useRef<Map<number, { scale: number; cancel: () => void }>>(new Map());
  const annotationsRef = useRef<ReaderAnnotationDto[]>([]);
  const persistRef = useRef(true);
  const progressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pages, setPages] = useState<PageInfo[]>([]);
  const [containerWidth, setContainerWidth] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [currentPage, setCurrentPage] = useState(0);
  const [toc, setToc] = useState<ReaderTocItem[]>([]);
  const [annotations, setAnnotations] = useState<ReaderAnnotationDto[]>([]);
  const [selection, setSelection] = useState<PdfSelection | null>(null);
  const [searchMarks, setSearchMarks] = useState<Array<{ page: number; start: number; end: number }>>([]);
  const [paintVersion, setPaintVersion] = useState(0);
  const highlightColor = useReaderPreferences((state) => state.highlightColor);
  const setHighlightColor = useReaderPreferences((state) => state.setHighlightColor);

  // Declared before the effects that call it: the React Compiler skips a
  // component that reads a memoized callback above its declaration.
  const scrollToPage = useCallback((index: number, smooth = true) => {
    const element = pageRefs.current[index];
    element?.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
  }, []);

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  // ── Load the document, its marks and the saved position ────────────────
  useEffect(() => {
    let cancelled = false;
    // These maps belong to this document; the cleanup clears the same ones.
    const renderedPages = rendered.current;
    const texts = pageText.current;
    (async () => {
      try {
        const [pdfjs, data] = await Promise.all([loadPdfjs(), fetchPdfBytes(contentId, source)]);
        if (cancelled) return;
        const doc = await pdfjs.getDocument({ data }).promise;
        if (cancelled) {
          void doc.destroy();
          return;
        }
        docRef.current = doc;
        // Page sizes up front so the scroll height is right before anything renders.
        const infos: PageInfo[] = [];
        for (let index = 1; index <= doc.numPages; index++) {
          const page = await doc.getPage(index);
          const viewport = page.getViewport({ scale: 1 });
          infos.push({ width: viewport.width, height: viewport.height });
          if (cancelled) return;
        }
        setPages(infos);
        setToc(await outlineToToc(doc).catch(() => []));

        let startPage = 0;
        try {
          const [{ annotations: saved }, { progress }] = await Promise.all([
            readerApi.annotations(targetKey),
            readerApi.progress(targetKey),
          ]);
          if (cancelled) return;
          setAnnotations(saved);
          annotationsRef.current = saved;
          startPage = Math.min(infos.length - 1, progress?.locator.locations.page ?? 0);
        } catch (error) {
          if (error instanceof ReaderApiError && error.code === "READER_NOT_MIGRATED") persistRef.current = false;
          else persistRef.current = false;
        }
        setPhase("ready");
        // A linked highlight wins over the saved position.
        const pending = useContentAnchorStore.getState().take(contentId);
        const anchored =
          pending?.kind === ANNOTATION_ANCHOR_KIND ? annotationsRef.current.find((item) => item.id === pending.id) : null;
        const goTo = anchored?.locator.locations.page ?? startPage;
        requestAnimationFrame(() => scrollToPage(goTo, false));
      } catch (error) {
        if (cancelled) return;
        setErrorMessage(error instanceof Error ? error.message : "Could not open this PDF");
        setPhase("error");
      }
    })();
    return () => {
      cancelled = true;
      for (const entry of renderedPages.values()) entry.cancel();
      renderedPages.clear();
      texts.clear();
      void docRef.current?.destroy();
      docRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the document changes; `source` is re-created by callers each render
  }, [contentId, source.kind, source.kind === "copy" ? source.url : ""]);

  // Fit-to-width follows the pane.
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setContainerWidth(element.clientWidth));
    observer.observe(element);
    setContainerWidth(element.clientWidth);
    return () => observer.disconnect();
  }, [phase]);

  const baseScale = useMemo(() => {
    const widest = pages.reduce((max, page) => Math.max(max, page.width), 0);
    if (!widest || !containerWidth) return 1;
    return Math.max(0.3, (containerWidth - 48) / widest);
  }, [pages, containerWidth]);
  const scale = baseScale * zoom;

  // ── Render pages near the viewport ─────────────────────────────────────
  const renderPage = useCallback(
    async (index: number) => {
      const doc = docRef.current;
      const host = pageRefs.current[index];
      if (!doc || !host) return;
      const existing = rendered.current.get(index);
      if (existing && Math.abs(existing.scale - scale) < 0.001) return;
      existing?.cancel();
      let cancelled = false;
      const pdfjs = await loadPdfjs();
      const page: PdfPage = await doc.getPage(index + 1);
      const viewport = page.getViewport({ scale });
      const ratio = window.devicePixelRatio || 1;
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      canvas.className = "absolute inset-0";
      const textDiv = document.createElement("div");
      textDiv.className = "textLayer";
      const task = page.render({
        canvas,
        canvasContext: canvas.getContext("2d")!,
        viewport,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
      });
      rendered.current.set(index, {
        scale,
        cancel: () => {
          cancelled = true;
          task.cancel();
        },
      });
      try {
        await task.promise;
      } catch {
        return; // cancelled by a newer render
      }
      if (cancelled) return;
      const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: textDiv, viewport });
      await layer.render().catch(() => undefined);
      if (cancelled) return;
      host.querySelectorAll("canvas, .textLayer").forEach((node) => node.remove());
      host.prepend(canvas);
      host.appendChild(textDiv);
      const { collectText } = await import("@/lib/domain/reader/anchoring");
      pageText.current.set(index, { text: collectText(textDiv).text, root: textDiv });
      setPaintVersion((value) => value + 1);
    },
    [scale]
  );

  useEffect(() => {
    if (phase !== "ready") return;
    const root = scrollRef.current;
    if (!root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const index = Number((entry.target as HTMLElement).dataset.page);
          void renderPage(index);
        }
      },
      { root, rootMargin: `${RENDER_MARGIN_PX}px 0px` }
    );
    pageRefs.current.forEach((element) => element && observer.observe(element));
    return () => observer.disconnect();
  }, [phase, renderPage, pages.length]);

  // ── Scroll position → current page + saved progress ────────────────────
  const onScroll = useCallback(() => {
    const root = scrollRef.current;
    if (!root || !pages.length) return;
    const top = root.scrollTop + 24;
    let index = 0;
    for (let i = 0; i < pageRefs.current.length; i++) {
      const element = pageRefs.current[i];
      if (element && element.offsetTop <= top) index = i;
    }
    setCurrentPage(index);
    if (!persistRef.current) return;
    if (progressTimer.current) clearTimeout(progressTimer.current);
    progressTimer.current = setTimeout(() => {
      const fraction = pages.length > 1 ? index / (pages.length - 1) : 1;
      void readerApi
        .saveProgress(targetKey, { locations: { page: index, totalProgression: fraction }, label: `Page ${index + 1}` }, fraction)
        .catch(() => undefined);
    }, 1200);
  }, [pages.length, targetKey]);

  // ── Marks ───────────────────────────────────────────────────────────────
  /** Where a mark is on its page now: its offsets if they still hold, else its quote. */
  const resolveMark = useCallback((annotation: ReaderAnnotationDto, page: number): { start: number; end: number } | null => {
    const entry = pageText.current.get(page);
    if (!entry) return null;
    const { start, end } = annotation.locator.locations;
    const quote = annotation.locator.text?.highlight;
    if (start !== undefined && end !== undefined && (!quote || entry.text.slice(start, end) === quote)) return { start, end };
    if (!quote) return null;
    const found = matchQuote(entry.text, { exact: quote, prefix: annotation.locator.text?.before, suffix: annotation.locator.text?.after }, start);
    return found ? { start: found.start, end: found.end } : null;
  }, []);

  // Quote-only marks (imports) get found on whichever rendered page holds them, once.
  useEffect(() => {
    if (phase !== "ready") return;
    const pending = annotationsRef.current.filter(
      (annotation) => annotation.kind !== "bookmark" && annotation.locator.locations.page === undefined && annotation.locator.text?.highlight
    );
    for (const annotation of pending) {
      for (const [page, entry] of pageText.current) {
        const found = matchQuote(entry.text, {
          exact: annotation.locator.text!.highlight!,
          prefix: annotation.locator.text?.before,
          suffix: annotation.locator.text?.after,
        });
        if (!found) continue;
        const locator: ReaderLocator = {
          ...annotation.locator,
          locations: { ...annotation.locator.locations, page, start: found.start, end: found.end },
          label: annotation.locator.label ?? `Page ${page + 1}`,
        };
        setAnnotations((current) => current.map((item) => (item.id === annotation.id ? { ...item, locator } : item)));
        if (persistRef.current) void readerApi.updateAnnotation(annotation.id, { locator }).catch(() => undefined);
        break;
      }
    }
  }, [paintVersion, phase]);

  // Paint marks and search hits onto every rendered page.
  useEffect(() => {
    if (phase !== "ready") return;
    for (const [page, entry] of pageText.current) {
      const host = pageRefs.current[page];
      if (!host || !entry.root) continue;
      host.querySelector(".dg-pdf-marks")?.remove();
      const layer = document.createElement("div");
      layer.className = "dg-pdf-marks";
      const hostRect = host.getBoundingClientRect();
      const paint = (start: number, end: number, apply: (div: HTMLDivElement) => void) => {
        void import("@/lib/domain/reader/anchoring").then(({ collectText, rangeForOffsets }) => {
          const range = rangeForOffsets(collectText(entry.root!), start, end);
          if (!range) return;
          for (const rect of Array.from(range.getClientRects())) {
            if (rect.width < 1 || rect.height < 1) continue;
            const div = document.createElement("div");
            div.className = "dg-pdf-mark";
            div.style.left = `${rect.left - hostRect.left}px`;
            div.style.top = `${rect.top - hostRect.top}px`;
            div.style.width = `${rect.width}px`;
            div.style.height = `${rect.height}px`;
            apply(div);
            layer.appendChild(div);
          }
        });
      };
      for (const annotation of annotations) {
        if (annotation.kind === "bookmark" || annotation.locator.locations.page !== page) continue;
        const where = resolveMark(annotation, page);
        if (!where) continue;
        const mark = markPaint(annotation.color, "light");
        paint(where.start, where.end, (div) => {
          div.dataset.annotation = annotation.id;
          if (mark.style === "underline") {
            div.dataset.underline = "";
            div.style.setProperty("--mark-color", mark.color);
          } else {
            div.style.background = mark.color;
            div.style.opacity = "0.55";
          }
        });
      }
      for (const hit of searchMarks) {
        if (hit.page !== page) continue;
        paint(hit.start, hit.end, (div) => {
          div.style.background = "rgba(234, 88, 12, 0.35)";
          div.style.pointerEvents = "none";
        });
      }
      host.appendChild(layer);
    }
  }, [annotations, paintVersion, phase, resolveMark, searchMarks]);

  // ── Selection → the mark popover; a click on a mark → its notes ────────
  const onPointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const clientX = event.clientX;
      const clientY = event.clientY;
      setTimeout(() => {
        const selected = window.getSelection();
        if (!selected || selected.isCollapsed || !selected.toString().trim()) {
          setSelection(null);
          // A plain click on a mark opens its notes (marks sit under the text layer).
          const hit = document
            .elementsFromPoint(clientX, clientY)
            .find((element) => element instanceof HTMLElement && element.dataset.annotation);
          if (hit) revealReaderSidebar(contentId, "notes");
          return;
        }
        const range = selected.getRangeAt(0);
        const pageEl = (range.startContainer.parentElement ?? null)?.closest<HTMLElement>("[data-page]");
        if (!pageEl) return;
        const page = Number(pageEl.dataset.page);
        const entry = pageText.current.get(page);
        if (!entry?.root) return;
        void import("@/lib/domain/reader/anchoring").then(({ collectText, offsetsForRange }) => {
          const collected = collectText(entry.root!);
          const offsets = offsetsForRange(collected, range);
          if (!offsets || offsets.end <= offsets.start) return;
          const selector = quoteSelectorForOffsets(collected.text, offsets.start, offsets.end);
          const rect = range.getBoundingClientRect();
          const host = scrollRef.current!.getBoundingClientRect();
          setSelection({
            page,
            start: offsets.start,
            end: offsets.end,
            text: selector.exact,
            before: selector.prefix ?? "",
            after: selector.suffix ?? "",
            x: rect.left + rect.width / 2 - host.left,
            y: rect.top - host.top + (scrollRef.current?.scrollTop ?? 0),
          });
        });
      }, 10);
    },
    [contentId]
  );

  const createAnnotation = useCallback(
    async (kind: "highlight" | "note", color: string, body?: string) => {
      if (!selection) return;
      if (!persistRef.current) {
        toast.error("Highlights can't be saved until the reader migration is applied");
        return;
      }
      const fraction = pages.length > 1 ? selection.page / (pages.length - 1) : 1;
      const locator: ReaderLocator = {
        locations: { page: selection.page, start: selection.start, end: selection.end, totalProgression: fraction },
        text: { before: selection.before, highlight: selection.text, after: selection.after },
        label: `Page ${selection.page + 1}`,
      };
      try {
        const { annotation } = await readerApi.createAnnotation({ targetKey, kind, locator, color, body: body ?? null });
        setAnnotations((current) => [...current, annotation]);
        window.getSelection()?.removeAllRanges();
        setSelection(null);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not save the highlight");
      }
    },
    [pages.length, selection, targetKey]
  );

  const addBookmark = useCallback(async () => {
    if (!persistRef.current) return;
    try {
      const fraction = pages.length > 1 ? currentPage / (pages.length - 1) : 1;
      const { annotation } = await readerApi.createAnnotation({
        targetKey,
        kind: "bookmark",
        locator: { locations: { page: currentPage, totalProgression: fraction }, label: `Page ${currentPage + 1}` },
      });
      setAnnotations((current) => [...current, annotation]);
      toast.success(`Bookmarked page ${currentPage + 1}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not bookmark");
    }
  }, [currentPage, pages.length, targetKey]);

  const removeAnnotation = useCallback(async (annotation: ReaderAnnotationDto) => {
    try {
      await readerApi.deleteAnnotation(annotation.id);
      setAnnotations((current) => current.filter((item) => item.id !== annotation.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete");
    }
  }, []);

  const updateAnnotation = useCallback(async (annotation: ReaderAnnotationDto, input: { color?: string; body?: string | null }) => {
    try {
      const { annotation: updated } = await readerApi.updateAnnotation(annotation.id, input);
      setAnnotations((current) => current.map((item) => (item.id === updated.id ? updated : item)));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update");
    }
  }, []);

  const goToAnnotation = useCallback(
    (annotation: ReaderAnnotationDto) => {
      const page = annotation.locator.locations.page;
      if (page !== undefined) scrollToPage(page);
      else toast.info("Imported highlight — not found in this PDF yet");
    },
    [scrollToPage]
  );

  // A wiki-link to a highlight, clicked while the PDF is open.
  const pendingAnchor = useContentAnchorStore((state) => state.pending[contentId] ?? null);
  useEffect(() => {
    if (!pendingAnchor || phase !== "ready") return;
    useContentAnchorStore.getState().take(contentId);
    const annotation =
      pendingAnchor.kind === ANNOTATION_ANCHOR_KIND ? annotationsRef.current.find((item) => item.id === pendingAnchor.id) : null;
    if (annotation) goToAnnotation(annotation);
    else toast.info("That highlight no longer exists");
  }, [contentId, goToAnnotation, pendingAnchor, phase]);

  // ── Search (the sidebar's Search view) ─────────────────────────────────
  const search = useMemo<ReaderSearchCapability>(
    () => ({
      placeholder: "Search this PDF",
      filters: [
        {
          id: "case",
          label: "Case",
          options: [
            { value: "any", label: "Any case" },
            { value: "match", label: "Match case" },
          ],
        },
      ],
      run: (query, onHits, filters) => {
        let cancelled = false;
        const doc = docRef.current;
        const matchCase = filters?.case === "match";
        void (async () => {
          if (!doc || !query.trim()) return;
          const needle = matchCase ? query : query.toLowerCase();
          const hits: ReaderSearchHit[] = [];
          const marks: Array<{ page: number; start: number; end: number }> = [];
          for (let index = 0; index < doc.numPages && hits.length < 300; index++) {
            const text = await pageTextFor(doc, index, pageText.current);
            if (cancelled) return;
            const hay = matchCase ? text : text.toLowerCase();
            for (let at = hay.indexOf(needle); at !== -1 && hits.length < 300; at = hay.indexOf(needle, at + needle.length)) {
              hits.push({
                id: `${index}:${at}:${at + needle.length}`,
                label: `Page ${index + 1}`,
                excerpt: {
                  pre: text.slice(Math.max(0, at - 50), at),
                  match: text.slice(at, at + needle.length),
                  post: text.slice(at + needle.length, at + needle.length + 60),
                },
              });
              marks.push({ page: index, start: at, end: at + needle.length });
            }
            if (index % 10 === 9) onHits([...hits], false);
          }
          if (!cancelled) {
            onHits(hits, true, hits.length >= 300 ? "First 300 matches" : undefined);
            setSearchMarks(marks);
          }
        })();
        return () => {
          cancelled = true;
        };
      },
      go: (hit) => {
        const page = Number(hit.id.split(":")[0]);
        if (Number.isFinite(page)) scrollToPage(page);
      },
      clear: () => setSearchMarks([]),
    }),
    [scrollToPage]
  );

  const goToHref = useCallback(
    (href: string) => {
      const page = Number(href.replace(/^page:/, ""));
      if (Number.isFinite(page)) scrollToPage(page);
    },
    [scrollToPage]
  );

  const markSent = useCallback((updated: ReaderAnnotationDto) => {
    setAnnotations((current) => current.map((item) => (item.id === updated.id ? updated : item)));
  }, []);

  // The right sidebar's Book tab: notes, contents, search, display.
  useEffect(() => {
    useReaderSession.getState().setOpenBook(contentId, {
      annotations,
      go: goToAnnotation,
      remove: (annotation) => void removeAnnotation(annotation),
      update: (annotation, input) => void updateAnnotation(annotation, input),
      sent: markSent,
      toc,
      currentLabel: `Page ${currentPage + 1}`,
      goToHref,
      search,
    });
  }, [annotations, contentId, currentPage, goToAnnotation, goToHref, markSent, removeAnnotation, search, toc, updateAnnotation]);
  useEffect(() => () => useReaderSession.getState().setOpenBook(contentId, null), [contentId]);

  // Speed read: one PDF page is one page.
  useEffect(() => {
    if (phase !== "ready") return;
    let page = currentPage;
    return registerSpeedReaderPagedSource(contentId, {
      current: async () => {
        const doc = docRef.current;
        if (!doc) return null;
        page = currentPage;
        return { text: await pageTextFor(doc, page, pageText.current), label: `Page ${page + 1}` };
      },
      next: async () => {
        const doc = docRef.current;
        if (!doc || page + 1 >= doc.numPages) return null;
        page += 1;
        scrollToPage(page, false);
        return { text: await pageTextFor(doc, page, pageText.current), label: `Page ${page + 1}` };
      },
    });
  }, [contentId, currentPage, phase, scrollToPage]);

  const mark = (style: MarkStyle, color: ReaderHighlightColor) => {
    setHighlightColor(color);
    void createAnnotation("highlight", markValue(style, color));
  };

  const iconButton = "rounded p-1.5 hover:bg-black/5 dark:hover:bg-white/10";
  const highlightCount = annotations.filter((item) => item.kind !== "bookmark").length;

  return (
    <div data-reader-root tabIndex={-1} className="dg-pdf flex h-full min-h-0 flex-col outline-none">
      {/* Secondary toolbar: PDF-specific only; view buttons are shortcuts into the right sidebar. */}
      <div className="flex items-center gap-1 border-b border-black/10 px-3 py-1.5 dark:border-white/10">
        <button type="button" title="Contents" onClick={() => revealReaderSidebar(contentId, "contents")} className={iconButton}>
          <List className="h-4 w-4" />
        </button>
        <div className="min-w-0 flex-1 px-1">
          <div className="truncate text-sm font-medium">{title}</div>
          {subtitle ? <div className="truncate text-[11px] text-muted-foreground">{subtitle}</div> : null}
        </div>
        {phase === "ready" && (
          <span className="shrink-0 px-1 text-[11px] tabular-nums text-muted-foreground">
            {currentPage + 1} / {pages.length}
          </span>
        )}
        <button type="button" title="Zoom out" onClick={() => setZoom((value) => clampZoom(value - 0.1))} className={iconButton}>
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          title="Fit width"
          onClick={() => setZoom(1)}
          className="rounded px-1 text-[11px] tabular-nums text-muted-foreground hover:bg-black/5 dark:hover:bg-white/10"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button type="button" title="Zoom in" onClick={() => setZoom((value) => clampZoom(value + 0.1))} className={iconButton}>
          <Plus className="h-4 w-4" />
        </button>
        <button type="button" title="Search this PDF" onClick={() => revealReaderSidebar(contentId, "search")} className={iconButton}>
          <Search className="h-4 w-4" />
        </button>
        <button type="button" title="Highlights & notes" onClick={() => revealReaderSidebar(contentId, "notes")} className={`relative ${iconButton}`}>
          <NotebookPen className="h-4 w-4" />
          {highlightCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 rounded-full bg-primary-fill px-1 text-[9px] leading-tight text-primary-foreground">
              {highlightCount}
            </span>
          )}
        </button>
        <button type="button" title="Bookmark this page" onClick={() => void addBookmark()} className={iconButton}>
          <Bookmark className="h-4 w-4" />
        </button>
        {toolbarExtra}
        {onBrowserViewer && (
          <button type="button" title="Open in the browser's PDF viewer (no highlights)" onClick={onBrowserViewer} className={iconButton}>
            <Undo2 className="h-4 w-4" />
          </button>
        )}
      </div>

      <div
        ref={scrollRef}
        onScroll={onScroll}
        onPointerUp={onPointerUp}
        className="relative min-h-0 flex-1 overflow-auto bg-black/[0.04] dark:bg-black/30"
      >
        {phase === "loading" && (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Opening PDF…
          </div>
        )}
        {phase === "error" && (
          <div className="mx-auto flex max-w-md flex-col items-center gap-2 py-16 text-center text-sm text-muted-foreground">
            <AlertTriangle className="h-6 w-6 text-amber-500" />
            <p>{errorMessage}</p>
            {source.kind === "copy" && (
              <a href={source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">
                <ExternalLink className="h-3.5 w-3.5" /> Open the PDF in a new tab
              </a>
            )}
          </div>
        )}
        {phase === "ready" && (
          <div className="flex flex-col items-center gap-4 px-6 py-6">
            {pages.map((info, index) => (
              <div
                key={index}
                ref={(element) => {
                  pageRefs.current[index] = element;
                }}
                data-page={index}
                className="relative shrink-0 bg-white shadow-md"
                style={
                  {
                    width: info.width * scale,
                    height: info.height * scale,
                    "--total-scale-factor": scale,
                    "--scale-factor": scale,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
        )}
        {selection && (
          <MarkPopover
            x={selection.x}
            y={selection.y}
            highlightColor={highlightColor}
            onMark={mark}
            onNote={(body) => void createAnnotation("note", markValue("highlight", parseMark(highlightColor).color), body)}
            onCopy={() => {
              void navigator.clipboard.writeText(`“${selection.text}” — ${title}, p. ${selection.page + 1}`);
              toast.success("Copied with citation");
              setSelection(null);
            }}
            onAsk={() => {
              askAiAboutSelection({ contentId, text: selection.text, title, where: `page ${selection.page + 1}` });
              setSelection(null);
            }}
          />
        )}
      </div>
    </div>
  );
}

// ── helpers ──────────────────────────────────────────────────────────────

async function fetchPdfBytes(contentId: string, source: PdfSource): Promise<ArrayBuffer> {
  if (source.kind === "file") {
    const response = await fetch(`/api/content/content/${contentId}/download?stream=true`, { credentials: "include" });
    if (!response.ok) throw new Error(`Couldn't load the PDF (${response.status})`);
    return response.arrayBuffer();
  }
  // An open copy: straight from its host when it allows it (no size limit,
  // no hop through our server); otherwise through the reader's guarded proxy.
  try {
    const direct = await fetch(source.url, { mode: "cors", credentials: "omit" });
    if (direct.ok) {
      const bytes = await direct.arrayBuffer();
      if (isPdf(bytes)) return bytes;
    }
  } catch {
    // CORS refused — expected for most publishers
  }
  const proxied = await fetch(`/api/reader/research/copy?contentId=${encodeURIComponent(contentId)}`, { credentials: "include" });
  if (!proxied.ok) {
    const body = (await proxied.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? `The open copy couldn't be read here (${proxied.status})`);
  }
  return proxied.arrayBuffer();
}

function isPdf(bytes: ArrayBuffer): boolean {
  const head = new Uint8Array(bytes.slice(0, 5));
  return String.fromCharCode(...head) === "%PDF-";
}

async function pageTextFor(doc: PdfDocument, index: number, cache: Map<number, PageText>): Promise<string> {
  const cached = cache.get(index);
  if (cached) return cached.text;
  const page = await doc.getPage(index + 1);
  const content = await page.getTextContent();
  const text = content.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
  cache.set(index, { text, root: null });
  return text;
}

/** The PDF's own outline as the reader's contents (`page:<n>` hrefs). */
async function outlineToToc(doc: PdfDocument): Promise<ReaderTocItem[]> {
  const outline = await doc.getOutline();
  if (!outline?.length) return [];
  const toItem = async (node: { title: string; dest: unknown; items?: unknown[] }): Promise<ReaderTocItem> => {
    let page = 0;
    try {
      const dest = typeof node.dest === "string" ? await doc.getDestination(node.dest) : (node.dest as unknown[] | null);
      const ref = Array.isArray(dest) ? dest[0] : null;
      if (ref && typeof ref === "object") page = await doc.getPageIndex(ref as Parameters<PdfDocument["getPageIndex"]>[0]);
      else if (typeof ref === "number") page = ref;
    } catch {
      // keep page 0
    }
    const children = (node.items ?? []) as Array<{ title: string; dest: unknown; items?: unknown[] }>;
    return {
      label: node.title || `Page ${page + 1}`,
      href: `page:${page}`,
      subitems: children.length ? await Promise.all(children.map(toItem)) : undefined,
    };
  };
  return Promise.all((outline as Array<{ title: string; dest: unknown; items?: unknown[] }>).map(toItem));
}
