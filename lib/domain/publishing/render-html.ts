/**
 * Serializes a published TipTap body to HTML for visitors. No database or React
 * here, so `pnpm publishing:safety:check` can run the real thing.
 */

import { DOMSerializer, Node, Fragment } from "@tiptap/pm/model";
import { getSchema, type JSONContent } from "@tiptap/core";
import { JSDOM } from "jsdom";
import { getServerExtensions } from "@/lib/domain/editor/extensions-server";
import { logger } from "@/lib/core/logger";
import { sanitizeSvg } from "@/lib/domain/content/svg-sanitizer";
import { sanitizePublishedHtml } from "@/lib/domain/content/published-html-sanitizer";
import { createSlugAssigner } from "@/lib/domain/content/heading-ids";

export interface VisualizationSource {
  mermaidSource?: string;
  cachedSvg?: string;
}

export type VisualizationSourceMap = Map<string, VisualizationSource>;

/**
 * Is this heading element a publishing block's internal headline (hero, CTA,
 * card, …) rather than authored prose? Block headlines must not receive
 * anchor ids: they would offset/collide the prose heading sequence, desyncing
 * published anchors from the editor's derived slugs — and they used to leak
 * into the published TOC. Every block-internal headline carries a `block-*`
 * class on the h element itself; authored headings never do (including ones
 * nested inside container blocks, which DO keep their anchors).
 */
function isBlockInternalHeading(el: HTMLElement): boolean {
  return Array.from(el.classList).some((cls) => cls.startsWith("block-"));
}

/**
 * Six-pass DOM post-processor:
 * 1. Assign unique `id` attributes to every heading so anchor links resolve.
 * 2. Fill each `.block-toc-list-placeholder` with the actual <ol> list,
 *    respecting the TOC block's `data-max-depth` attribute.
 * 3. Synthesize a `.block-tabs-bar` for every `.block-tabs` by reading each
 *    child panel's `data-label`, and mark the active panel/button per
 *    `data-active-tab`. (Panels can't compute their own active state in
 *    renderHTML because they don't see their parent's attrs.)
 * 4. Strip elements marked `data-form-empty="true"`. Form-input blocks
 *    (text-input, date-input, select-input, etc.) emit this marker when
 *    their value is empty so the publisher omits them entirely — keeping
 *    the published output clean of "unfilled form" artifacts.
 * 5. Strip elements marked `data-publisher-omit="true"`. Different
 *    semantic from data-form-empty: these blocks (currently calendar) are
 *    deliberately not rendered on the publisher for privacy/data-stale
 *    reasons regardless of whether they have content.
 * 6. Inject visualization sources: mermaid blocks get `<pre class="mermaid">
 *    {source}</pre>` for client-side hydration; excalidraw blocks get the
 *    cached SVG inline (or a styled "Drawing — view in app" placeholder
 *    if the cache hasn't been populated yet). Source map is fetched
 *    upstream by fetchVisualizationSources().
 */
function postProcessDom(
  container: HTMLElement,
  jsdomDocument: Document,
  visualizationSources: VisualizationSourceMap,
): void {
  // Pass 1 — heading IDs (prose headings only; same derived-slug algorithm as
  // the editor, outline, and TOC — see lib/domain/content/heading-ids.ts)
  const assignSlug = createSlugAssigner();
  const headingData: Array<{ level: number; text: string; id: string }> = [];
  container.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6").forEach((el) => {
    if (isBlockInternalHeading(el)) return;
    const text = el.textContent ?? "";
    const id = assignSlug(text);
    if (id === null) return; // blank headings are not linkable
    el.id = id;
    headingData.push({ level: parseInt(el.tagName[1]!, 10), text, id });
  });

  // Pass 2 — TOC placeholders
  container.querySelectorAll<HTMLElement>(".block-toc-list-placeholder").forEach((placeholder) => {
    const nav = placeholder.closest<HTMLElement>('nav[data-block-type="tableOfContents"]');
    const maxDepth = parseInt(nav?.getAttribute("data-max-depth") ?? "3", 10);
    const entries = headingData.filter((h) => h.level <= maxDepth);
    if (entries.length === 0) {
      const empty = jsdomDocument.createElement("p");
      empty.className = "block-toc-empty";
      empty.textContent = "No headings found";
      placeholder.appendChild(empty);
      return;
    }
    const minLevel = Math.min(...entries.map((e) => e.level));
    const ol = jsdomDocument.createElement("ol");
    ol.className = "block-toc-list";
    entries.forEach((entry) => {
      const li = jsdomDocument.createElement("li");
      li.className = `block-toc-item block-toc-item--h${entry.level}`;
      if (entry.level > minLevel) li.style.paddingLeft = `${entry.level - minLevel}rem`;
      const a = jsdomDocument.createElement("a");
      a.href = `#${entry.id}`;
      a.className = "block-toc-link";
      a.textContent = entry.text;
      li.appendChild(a);
      ol.appendChild(li);
    });
    placeholder.appendChild(ol);
  });

  // Pass 3 — Tabs: build tab bar + mark active panel
  container.querySelectorAll<HTMLElement>(".block-tabs").forEach((tabsEl) => {
    const activeIndex = parseInt(tabsEl.getAttribute("data-active-tab") ?? "0", 10);
    const content = tabsEl.querySelector<HTMLElement>(".block-tabs-content");
    if (!content) return;
    const panels = Array.from(content.querySelectorAll<HTMLElement>(":scope > .block-tab-panel"));
    if (panels.length === 0) return;

    const bar = jsdomDocument.createElement("div");
    bar.className = "block-tabs-bar";

    panels.forEach((panel, i) => {
      const label = panel.getAttribute("data-label") || `Tab ${i + 1}`;
      const isActive = i === activeIndex;

      const btn = jsdomDocument.createElement("button");
      btn.className = "block-tab-btn" + (isActive ? " block-tab-active" : "");
      btn.type = "button";
      const labelSpan = jsdomDocument.createElement("span");
      labelSpan.className = "block-tab-label";
      labelSpan.textContent = label;
      btn.appendChild(labelSpan);
      bar.appendChild(btn);

      panel.classList.add(isActive ? "block-tab-panel-active" : "block-tab-panel-hidden");
    });

    tabsEl.insertBefore(bar, content);
  });

  // Pass 4 — Strip empty form-input blocks (text-input, date-input, etc.)
  // Policy: forms with no value contribute nothing to the published page.
  container.querySelectorAll<HTMLElement>('[data-form-empty="true"]').forEach((el) => {
    el.remove();
  });

  // Pass 5 — Strip blocks explicitly omitted from publisher.
  // Currently: calendar (privacy + staleness). May extend later if
  // other blocks need a "never on publisher" policy.
  container.querySelectorAll<HTMLElement>('[data-publisher-omit="true"]').forEach((el) => {
    el.remove();
  });

  // Pass 6 — Visualization injection (mermaid + excalidraw).
  container.querySelectorAll<HTMLElement>('[data-block-type="mermaidBlock"]').forEach((el) => {
    const contentId = el.getAttribute("data-content-id") ?? "";
    const source = visualizationSources.get(contentId)?.mermaidSource;
    if (!source) {
      // No source available — emit an empty marker that the publisher
      // CSS can hide. (Editing without saving leaves the row absent.)
      el.classList.add("block-mermaid-empty");
      el.textContent = "";
      return;
    }
    el.classList.add("block-mermaid-rendered");
    // <pre class="mermaid">{source}</pre> is the standard hydration
    // target — the client-side MermaidHydrate script picks these up.
    el.textContent = "";
    const pre = jsdomDocument.createElement("pre");
    pre.className = "mermaid";
    pre.textContent = source;
    el.appendChild(pre);
  });

  container.querySelectorAll<HTMLElement>('[data-block-type="excalidrawBlock"]').forEach((el) => {
    const contentId = el.getAttribute("data-content-id") ?? "";
    const cachedSvg = visualizationSources.get(contentId)?.cachedSvg;
    if (cachedSvg) {
      // cachedSvg is attacker-controllable via the Excalidraw collab flush
      // path — any user with edit access can plant arbitrary SVG. Sanitize
      // with the DOMPurify SVG profile before innerHTML to strip <script>,
      // event-handler attrs, and dangerous URI schemes.
      el.classList.add("block-excalidraw-rendered");
      el.innerHTML = sanitizeSvg(cachedSvg);
      return;
    }
    // No cached SVG → emit a styled placeholder. The editor save flow
    // will populate the cache in a follow-up commit; until then this
    // is what visitors see.
    el.classList.add("block-excalidraw-placeholder");
    el.textContent = "";
    const placeholder = jsdomDocument.createElement("div");
    placeholder.className = "block-excalidraw-placeholder-inner";
    placeholder.textContent = "Drawing — open in the app to view";
    el.appendChild(placeholder);
  });
}

let cachedSchema: ReturnType<typeof getSchema> | undefined;
/** The extension list is fixed at build time, so the schema is too. */
const publishedSchema = () => (cachedSchema ??= getSchema(getServerExtensions()));

/** The article body as HTML, already sanitized: nothing may add to it afterwards. */
export function renderPublishedHtml(
  doc: JSONContent,
  visualizationSources: VisualizationSourceMap,
): string {
  const schema = publishedSchema();
  const contentNode = Node.fromJSON(schema, doc);

  const { document: jsdomDocument } = new JSDOM("").window;
  const serializer = DOMSerializer.fromSchema(schema);

  // Try full serialization first (fast path).
  try {
    const fragment = serializer.serializeFragment(contentNode.content, {
      document: jsdomDocument,
    });
    const container = jsdomDocument.createElement("div");
    container.appendChild(fragment);
    postProcessDom(container, jsdomDocument, visualizationSources);
    return sanitizePublishedHtml(container.innerHTML);
  } catch (fullErr) {
    // Full pass failed — fall back to per-node serialization so one broken
    // block doesn't blank the entire page.
    logger.warn({
      layer: "editor",
      event: "public_render_full:failed",
      summary: "full serialization failed, falling back to per-node",
      error: fullErr,
    });
    const container = jsdomDocument.createElement("div");
    contentNode.content.forEach((node) => {
      try {
        const nodeFrag = serializer.serializeFragment(Fragment.from(node), {
          document: jsdomDocument,
        });
        container.appendChild(nodeFrag);
      } catch (nodeErr) {
        logger.error({
          layer: "editor",
          event: "public_render_node:caught",
          summary: "per-node serialization failed — skipping block",
          attrs: { node_type: node.type.name },
          error: nodeErr,
        });
      }
    });
    postProcessDom(container, jsdomDocument, visualizationSources);
    return sanitizePublishedHtml(container.innerHTML);
  }
}
