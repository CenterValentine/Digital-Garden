/**
 * Full text → reflowable HTML sections (pure; no network, no server-only) —
 * the conversion half of `server/fulltext.ts`, kept here so `research:check`
 * pins it on fixtures.
 *
 * Why a converter of our own: the maintained JS JATS packages (`jats-xml`,
 * Curvenote) expose types and accessors, not an HTML rendering; JATS's
 * reading-relevant core (sections, paragraphs, figures, tables, lists, refs,
 * inline formatting, MathML) is small and maps one-to-one onto HTML.
 */

import { JSDOM } from "jsdom";
import type { ReflowFormat } from "./types";

export interface FullTextSection {
  id: string;
  title: string;
  html: string;
}

export interface FullTextDto {
  format: ReflowFormat;
  title: string;
  sections: FullTextSection[];
  /** Where it came from, for the "source" line. */
  sourceUrl: string;
  host: string;
}

export class FullTextUnavailable extends Error {}

const MATHML_NS = "http://www.w3.org/1998/Math/MathML";

/** Copy a MathML subtree into `doc` with unprefixed MathML-namespace elements. */
function cloneMath(node: Node, doc: Document): Node {
  if (node.nodeType === 3) return doc.createTextNode(node.nodeValue ?? "");
  if (node.nodeType !== 1) return doc.createTextNode("");
  const source = node as Element;
  const copy = doc.createElementNS(MATHML_NS, source.localName);
  for (const attr of Array.from(source.attributes)) {
    if (attr.name.startsWith("xmlns")) continue;
    copy.setAttribute(attr.localName, attr.value);
  }
  for (const child of Array.from(source.childNodes)) copy.appendChild(cloneMath(child, doc));
  return copy;
}

const JATS_INLINE: Record<string, string> = {
  italic: "em",
  bold: "strong",
  sup: "sup",
  sub: "sub",
  monospace: "code",
  underline: "u",
  "sc": "span",
};

/**
 * JATS XML → sections of HTML. Exported for the gate (`research:check`),
 * which pins the mapping on a fixture article.
 */
export function jatsToSections(xml: string, pmcid: string): Omit<FullTextDto, "sourceUrl" | "host"> {
  const dom = new JSDOM(xml, { contentType: "text/xml" });
  const doc = dom.window.document;
  if (doc.getElementsByTagName("parsererror").length) throw new FullTextUnavailable("Malformed full-text XML");
  const out = new JSDOM("<!doctype html><body></body>").window.document;
  const text = (node: Element | null | undefined) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
  const title = text(doc.querySelector("article-meta title-group article-title")) || "Article";

  const convert = (node: Node): Node | null => {
    if (node.nodeType === 3) return out.createTextNode(node.nodeValue ?? "");
    if (node.nodeType !== 1) return null;
    const element = node as Element;
    const name = element.localName;
    const children = () => Array.from(element.childNodes).map(convert).filter((child): child is Node => Boolean(child));
    const make = (tag: string, attrs: Record<string, string> = {}) => {
      const created = out.createElement(tag);
      for (const [key, value] of Object.entries(attrs)) created.setAttribute(key, value);
      for (const child of children()) created.appendChild(child);
      return created;
    };
    switch (name) {
      case "p":
        return make("p");
      case "title":
        return null; // section titles are emitted by `section()`
      case "sec":
        return section(element, 3);
      case "list": {
        const ordered = element.getAttribute("list-type") === "order" || element.getAttribute("list-type")?.startsWith("alpha") || element.getAttribute("list-type")?.startsWith("roman");
        return make(ordered ? "ol" : "ul");
      }
      case "list-item":
        return make("li");
      case "ext-link":
      case "uri": {
        const href = element.getAttribute("xlink:href") ?? element.getAttribute("href") ?? element.textContent ?? "";
        return /^https?:\/\//.test(href) ? make("a", { href, target: "_blank", rel: "noreferrer" }) : make("span");
      }
      case "xref": {
        const rid = element.getAttribute("rid") ?? "";
        const type = element.getAttribute("ref-type");
        const anchor = make("a", { href: `#${rid.split(/\s+/)[0]}` });
        if (type === "bibr") {
          const sup = out.createElement("sup");
          sup.appendChild(anchor);
          return sup;
        }
        return anchor;
      }
      case "fig": {
        const figure = out.createElement("figure");
        if (element.getAttribute("id")) figure.id = element.getAttribute("id")!;
        const graphic = element.querySelector("graphic");
        const href = graphic?.getAttribute("xlink:href");
        if (href) {
          const img = out.createElement("img");
          img.setAttribute("src", `https://europepmc.org/articles/${pmcid}/bin/${href}${/\.(jpe?g|png|gif|tiff?|svg|webp)$/i.test(href) ? "" : ".jpg"}`);
          img.setAttribute("alt", text(element.querySelector("caption")) || text(element.querySelector("label")));
          img.setAttribute("loading", "lazy");
          figure.appendChild(img);
        }
        const caption = out.createElement("figcaption");
        const label = text(element.querySelector("label"));
        if (label) {
          const strong = out.createElement("strong");
          strong.textContent = `${label}. `;
          caption.appendChild(strong);
        }
        const captionNode = element.querySelector("caption");
        if (captionNode) for (const child of Array.from(captionNode.childNodes).map(convert)) if (child) caption.appendChild(child);
        figure.appendChild(caption);
        return figure;
      }
      case "table-wrap": {
        const figure = out.createElement("figure");
        if (element.getAttribute("id")) figure.id = element.getAttribute("id")!;
        const caption = out.createElement("figcaption");
        const label = text(element.querySelector("label"));
        caption.textContent = [label, text(element.querySelector("caption"))].filter(Boolean).join(". ");
        figure.appendChild(caption);
        const table = element.querySelector("table");
        if (table) {
          const converted = convert(table);
          if (converted) figure.appendChild(converted);
        }
        return figure;
      }
      case "table":
      case "thead":
      case "tbody":
      case "tfoot":
      case "tr":
      case "th":
      case "td": {
        const attrs: Record<string, string> = {};
        for (const attr of ["colspan", "rowspan"]) if (element.getAttribute(attr)) attrs[attr] = element.getAttribute(attr)!;
        return make(name, attrs);
      }
      case "ref-list":
        return refList(element);
      case "fn-group": {
        const ol = out.createElement("ol");
        for (const fn of Array.from(element.children).filter((child) => child.localName === "fn")) {
          const li = out.createElement("li");
          if (fn.getAttribute("id")) li.id = fn.getAttribute("id")!;
          for (const child of Array.from(fn.childNodes).map(convert)) if (child) li.appendChild(child);
          ol.appendChild(li);
        }
        return ol;
      }
      case "disp-quote":
        return make("blockquote");
      case "boxed-text":
        return make("aside");
      case "disp-formula":
      case "inline-formula": {
        const math = element.getElementsByTagNameNS(MATHML_NS, "math")[0] ?? element.querySelector("math");
        if (math) {
          // Rebuilt unprefixed in the MathML namespace: `<mml:math>` would not
          // reparse as math in an HTML document.
          const imported = cloneMath(math, out);
          if (name === "disp-formula") {
            const div = out.createElement("div");
            div.className = "formula";
            div.appendChild(imported);
            return div;
          }
          return imported;
        }
        const tex = element.querySelector("tex-math");
        const code = out.createElement("code");
        code.textContent = text(tex) || text(element);
        return code;
      }
      case "label":
      case "caption":
      case "graphic":
      case "object-id":
      case "alternatives":
        return null;
      default: {
        const inline = JATS_INLINE[name];
        if (inline) return make(inline);
        // Unknown wrappers keep their content.
        const fragment = out.createDocumentFragment();
        for (const child of children()) fragment.appendChild(child);
        return fragment;
      }
    }
  };

  /** A JATS ref-list (anywhere: Europe PMC often nests it in the body) → an ordered list with DOI links. */
  const refList = (element: Element): Node => {
    const ol = out.createElement("ol");
    ol.className = "references";
    for (const ref of Array.from(element.querySelectorAll("ref"))) {
      const li = out.createElement("li");
      if (ref.getAttribute("id")) li.id = ref.getAttribute("id")!;
      const citation = ref.querySelector("mixed-citation, element-citation, citation");
      li.textContent = text(citation?.querySelector('named-content[content-type="citation-string"]') ?? citation) || text(ref);
      const doi =
        ref.querySelector('pub-id[pub-id-type="doi"]')?.textContent?.trim() ??
        ref.querySelector('ext-link[ext-link-type="doi"]')?.getAttribute("xlink:href")?.trim();
      if (doi) {
        li.appendChild(out.createTextNode(" "));
        const a = out.createElement("a");
        a.setAttribute("href", `https://doi.org/${doi}`);
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noreferrer");
        a.textContent = `doi:${doi}`;
        li.appendChild(a);
      }
      ol.appendChild(li);
    }
    return ol;
  };

  const section = (element: Element, level: number): Node => {
    const wrapper = out.createElement("section");
    if (element.getAttribute("id")) wrapper.id = element.getAttribute("id")!;
    const heading = text(Array.from(element.children).find((child) => child.localName === "title"));
    if (heading) {
      const h = out.createElement(`h${Math.min(6, level)}`);
      h.textContent = heading;
      wrapper.appendChild(h);
    }
    for (const child of Array.from(element.childNodes)) {
      if (child.nodeType === 1 && (child as Element).localName === "sec") wrapper.appendChild(section(child as Element, level + 1));
      else {
        const converted = convert(child);
        if (converted) wrapper.appendChild(converted);
      }
    }
    return wrapper;
  };

  const sections: FullTextSection[] = [];
  const push = (id: string, heading: string, node: Node) => {
    const holder = out.createElement("div");
    holder.appendChild(node);
    const html = holder.innerHTML.trim();
    if (html) sections.push({ id, title: heading, html });
  };

  const abstract = doc.querySelector("article-meta abstract");
  if (abstract) {
    const node = out.createElement("section");
    const h = out.createElement("h2");
    h.textContent = "Abstract";
    node.appendChild(h);
    for (const child of Array.from(abstract.childNodes)) {
      if (child.nodeType === 1 && (child as Element).localName === "sec") node.appendChild(section(child as Element, 3));
      else {
        const converted = convert(child);
        if (converted) node.appendChild(converted);
      }
    }
    push("abstract", "Abstract", node);
  }

  const body = doc.querySelector("body");
  if (body) {
    const topSecs = Array.from(body.children).filter((child) => child.localName === "sec");
    if (topSecs.length) {
      // Anything before the first <sec> is an untitled introduction.
      const lead = out.createElement("section");
      for (const child of Array.from(body.childNodes)) {
        if (child.nodeType === 1 && (child as Element).localName === "sec") break;
        const converted = convert(child);
        if (converted) lead.appendChild(converted);
      }
      if (lead.textContent?.trim()) push("intro", "Introduction", lead);
      topSecs.forEach((sec, index) => {
        const heading = text(Array.from(sec.children).find((child) => child.localName === "title")) || `Section ${index + 1}`;
        push(sec.getAttribute("id") || `sec-${index + 1}`, heading, section(sec, 2));
      });
    } else {
      const whole = out.createElement("section");
      for (const child of Array.from(body.childNodes)) {
        const converted = convert(child);
        if (converted) whole.appendChild(converted);
      }
      push("body", "Article", whole);
    }
  }

  const back = doc.querySelector("back");
  const ack = back?.querySelector("ack");
  if (ack) push("ack", "Acknowledgments", section(ack, 2));
  const refs = back?.querySelector("ref-list");
  if (refs) {
    const node = out.createElement("section");
    const h = out.createElement("h2");
    h.textContent = text(Array.from(refs.children).find((child) => child.localName === "title")) || "References";
    node.appendChild(h);
    node.appendChild(refList(refs));
    push("references", h.textContent ?? "References", node);
  }

  if (!sections.length) throw new FullTextUnavailable("The full text had no readable body");
  return { format: "jats", title, sections };
}

/** LaTeXML HTML → sections. Exported for the gate. */
export function arxivHtmlToSections(html: string, baseUrl: string): Omit<FullTextDto, "sourceUrl" | "host"> {
  // The page URL itself is the base (arXiv's relative asset paths start from
  // /html/, e.g. "1706.03762v7/Figures/x.png" beside "/html/1706.03762").
  const dom = new JSDOM(html, { url: baseUrl });
  const doc = dom.window.document;
  const article = doc.querySelector("article.ltx_document") ?? doc.querySelector("article") ?? doc.body;
  if (!article) throw new FullTextUnavailable("No article in the arXiv HTML");
  for (const node of Array.from(article.querySelectorAll("script, style, link, noscript, .ltx_page_logo, .package-alerts"))) node.remove();
  // Absolute asset and link URLs (the reader renders sections from blob: URLs).
  for (const node of Array.from(article.querySelectorAll("[src]"))) node.setAttribute("src", (node as HTMLImageElement).src);
  for (const node of Array.from(article.querySelectorAll("a[href]"))) {
    const href = node.getAttribute("href") ?? "";
    if (!href.startsWith("#")) node.setAttribute("href", (node as HTMLAnchorElement).href);
  }
  const text = (node: Element | null) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();
  const title = text(article.querySelector(".ltx_title_document")) || doc.title || "arXiv paper";

  const sections: FullTextSection[] = [];
  const abstract = article.querySelector(".ltx_abstract");
  if (abstract) sections.push({ id: "abstract", title: "Abstract", html: abstract.outerHTML });
  const parts = Array.from(article.querySelectorAll(":scope > section, :scope > .ltx_section, :scope > .ltx_appendix, :scope > .ltx_bibliography"));
  parts.forEach((part, index) => {
    const heading = text(part.querySelector(".ltx_title")) || (part.classList.contains("ltx_bibliography") ? "References" : `Section ${index + 1}`);
    sections.push({ id: part.id || `part-${index + 1}`, title: heading, html: part.outerHTML });
  });
  if (!sections.length) sections.push({ id: "body", title, html: article.innerHTML });
  return { format: "arxiv-html", title, sections };
}

// ── eCFR (one CFR section) ───────────────────────────────────────────────

/**
 * An eCFR renderer section (`<div class="section"><h4>§ …</h4><div id="p-…(a)">…`)
 * → one reading section per top-level paragraph, titled "(a) Heading", so a
 * long section gets a usable table of contents. Short sections stay whole.
 */
export function ecfrToSections(html: string, citation: string): Omit<FullTextDto, "sourceUrl" | "host"> {
  const document = new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
  document.querySelectorAll("script, style").forEach((node) => node.remove());
  const root = document.querySelector("div.section") ?? document.body;
  const heading = root.querySelector("h4")?.textContent?.replace(/\s+/g, " ").trim() ?? citation;
  const paragraphs = [...root.children].filter((child) => child.tagName === "DIV" && /^p-/.test(child.id));
  const tail = [...root.children].filter((child) => child.tagName !== "H4" && !paragraphs.includes(child));
  if (paragraphs.length < 3) {
    root.querySelector("h4")?.remove();
    return { format: "ecfr", title: heading, sections: [{ id: "section", title: heading, html: root.innerHTML }] };
  }
  const sections: FullTextSection[] = paragraphs.map((paragraph, index) => {
    const label = paragraph.querySelector("p")?.getAttribute("data-title")?.replace(/^[\d.]+/, "") ?? `(${index + 1})`;
    const sub = paragraph.querySelector(".paragraph-heading")?.textContent?.replace(/[\s—–-]+$/, "").trim();
    return { id: paragraph.id.replace(/[^\w-]/g, "_"), title: sub ? `${label} ${sub}` : label, html: paragraph.outerHTML };
  });
  if (tail.length) sections.push({ id: "notes", title: "Notes and history", html: tail.map((node) => node.outerHTML).join("") });
  return { format: "ecfr", title: heading, sections };
}

// ── Court opinions (CourtListener) ───────────────────────────────────────

const OPINION_LABELS: Record<string, string> = {
  "010combined": "Opinion",
  "015unamimous": "Unanimous opinion",
  "020lead": "Opinion of the Court",
  "025plurality": "Plurality opinion",
  "030concurrence": "Concurrence",
  "035concurrenceinpart": "Concurring in part",
  "040dissent": "Dissent",
  "050addendum": "Addendum",
  "060remittitur": "Remittitur",
  "070rehearing": "Rehearing",
  "080onthemerits": "On the merits",
  "090onmotiontostrike": "On motion to strike",
};

/** A case's opinions (majority, concurrences, dissents) → one reading section each. */
export function opinionsToSections(
  caseName: string,
  opinions: Array<{ type?: string; author?: string; html?: string | null; text?: string | null }>
): Omit<FullTextDto, "sourceUrl" | "host"> {
  const sections: FullTextSection[] = [];
  opinions.forEach((opinion, index) => {
    const body = opinion.html?.trim()
      ? opinion.html
      : opinion.text?.trim()
        ? `<pre style="white-space:pre-wrap;font-family:inherit">${opinion.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</pre>`
        : null;
    if (!body) return;
    const document = new JSDOM(`<!doctype html><body>${body}</body>`).window.document;
    document.querySelectorAll("script, style").forEach((node) => node.remove());
    // Citation links point at CourtListener: keep them, absolute.
    document.querySelectorAll("a[href^='/']").forEach((link) => link.setAttribute("href", `https://www.courtlistener.com${link.getAttribute("href")}`));
    const label = OPINION_LABELS[opinion.type ?? ""] ?? "Opinion";
    sections.push({ id: `opinion-${index + 1}`, title: opinion.author ? `${label} (${opinion.author})` : label, html: document.body.innerHTML });
  });
  return { format: "opinion", title: caseName, sections };
}
