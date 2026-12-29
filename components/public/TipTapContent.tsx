/**
 * Server component: renders a TipTap JSON document to HTML.
 *
 * TipTap v3's generateHTML calls DOMSerializer.serializeFragment which needs
 * a real DOM document. We bypass the TipTap wrapper and call ProseMirror
 * directly, passing a jsdom document so it works in Node.js server components.
 *
 * Visualization blocks (mermaidBlock, excalidrawBlock) reference their data
 * via a contentId pointing to a VisualizationPayload row. This component is
 * an async server component so it can batch-fetch those sources up front
 * and inject them into the rendered HTML (mermaid: source for client-side
 * hydration; excalidraw: cached SVG when present, placeholder otherwise).
 */

import { getActiveTrace, logger, withSpan } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { publicSafeBody } from "@/lib/domain/content/public-safe-body";
import {
  renderPublishedHtml,
  type VisualizationSourceMap,
} from "@/lib/domain/publishing/render-html";
import type { JSONContent } from "@tiptap/core";

interface TipTapContentProps {
  bodyJson: JSONContent;
  className?: string;
}

/**
 * Walk the TipTap JSON to find every visualization-block contentId.
 * Returns contentIds split by engine so we can shape the DB query.
 */
function collectVisualizationContentIds(json: JSONContent): {
  mermaid: string[];
  excalidraw: string[];
} {
  const mermaid: string[] = [];
  const excalidraw: string[] = [];
  function walk(node: JSONContent | undefined | null) {
    if (!node || typeof node !== "object") return;
    const id = (node.attrs?.contentId as string | undefined) ?? null;
    if (id) {
      if (node.type === "mermaidBlock") mermaid.push(id);
      else if (node.type === "excalidrawBlock") excalidraw.push(id);
    }
    if (Array.isArray(node.content)) node.content.forEach(walk);
  }
  walk(json);
  return { mermaid, excalidraw };
}

/**
 * Batch-fetch visualization sources for every block in this document.
 * One query per engine type. Returns a Map keyed by contentId.
 *
 * Wrapped in a span when called from a traced context (the public page
 * route now opens one via withPageTrace). When invoked from contexts
 * without a trace (build-time prerender, scripts), the span call is
 * skipped — bare DB query, logger.warn fallback on failure.
 */
async function fetchVisualizationSources(
  json: JSONContent,
): Promise<VisualizationSourceMap> {
  const { mermaid, excalidraw } = collectVisualizationContentIds(json);
  if (mermaid.length === 0 && excalidraw.length === 0) {
    return new Map();
  }

  const doFetch = async (): Promise<VisualizationSourceMap> => {
    const map: VisualizationSourceMap = new Map();
    try {
      const rows = await prisma.visualizationPayload.findMany({
        where: { contentId: { in: [...mermaid, ...excalidraw] } },
        select: { contentId: true, engine: true, data: true },
      });
      for (const row of rows) {
        if (row.engine === "mermaid") {
          const source = (row.data as { source?: string })?.source ?? "";
          map.set(row.contentId, { mermaidSource: source });
        } else if (row.engine === "excalidraw") {
          const cachedSvg = (row.data as { cachedSvg?: string })?.cachedSvg;
          map.set(row.contentId, { cachedSvg });
        }
      }
    } catch (err) {
      logger.warn({
        layer: "editor",
        event: "public_render_visualization_fetch:failed",
        summary: "could not fetch visualization sources; diagrams will render empty",
        error: err,
      });
    }
    return map;
  };

  // Span only when trace context exists — withSpan throws without one.
  if (!getActiveTrace()) return doFetch();
  return withSpan(
    { layer: "editor", name: "publisher_visualization_fetch" },
    {
      summary: `fetch ${mermaid.length + excalidraw.length} visualization source(s)`,
      attrs: {
        mermaid_count: mermaid.length,
        excalidraw_count: excalidraw.length,
      },
    },
    async (span) => {
      const result = await doFetch();
      span.attr("rows_returned", result.size);
      return result;
    },
  );
}

// Ensure every node has a content array — ProseMirror fromJSON is tolerant
// of missing content but the recursive normalisation avoids edge-case errors.
function normalizeDoc(node: JSONContent): JSONContent {
  if (!node || typeof node !== "object") return node;
  return {
    ...node,
    content: (node.content ?? []).map(normalizeDoc),
  };
}

export async function TipTapContent({ bodyJson, className }: TipTapContentProps) {
  // Private (commented-out) content never reaches a visitor: it is removed
  // from the JSON before serialisation, so no CSS or DOM pass has to hide it.
  // A Note Window keeps only its title the same way — its target/block ids
  // are the author's (ServerNoteWindow renders every attr for round-trip
  // symmetry, so the stripping has to happen here, at the seam).
  // Comment anchors are stripped too (text kept): the published page shows
  // the passage, never the discussion's handle.
  // One shared seam (lib/domain/content/public-safe-body.ts): the Markdown
  // alternates call the same function.
  const normalized = normalizeDoc(publicSafeBody(bodyJson));
  const visualizationSources = await fetchVisualizationSources(normalized);
  let html = "";
  try {
    html = renderPublishedHtml(normalized, visualizationSources);
  } catch (err) {
    logger.error({
      layer: "editor",
      event: "public_render:caught",
      summary: "TipTapContent server-render failed (returned fallback HTML)",
      error: err,
    });
    html = "<p><em>Content could not be rendered.</em></p>";
  }

  return (
    <div
      className={className ?? "public-prose"}
      // Browser extensions (e.g. crypto wallets) sometimes mutate innerHTML
      // before React hydrates, causing a benign mismatch warning.
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
