/**
 * A foliate book built from HTML sections (a research paper's reflowed full
 * text), so it renders through the same BookReader as an EPUB: themes, CFI
 * marks, search, contents, progress, speed read.
 *
 * foliate's View reads only a handful of members from a book: `sections`
 * (each with `load()` → a URL the paginator iframes, `createDocument()` for
 * search and anchoring, `size`, `linear`), `toc`, `metadata`, `dir`, and
 * `resolveHref` / `splitTOCHref` / `getTOCFragment` for links and contents.
 * Cross-section links (`#ref-12` in the body → the References section) are
 * resolved through an id → section index built once.
 */

import type { FoliateBook } from "foliate-js/view.js";
import { sanitizeBookMarkup } from "./sanitize";

export interface SyntheticSection {
  id: string;
  title: string;
  html: string;
}

const BASE_CSS = `
  figure { margin: 1.2em 0; }
  figure img { max-width: 100%; height: auto; display: block; margin: 0 auto; }
  figcaption { font-size: 0.85em; opacity: 0.8; margin-top: 0.4em; }
  table { border-collapse: collapse; font-size: 0.85em; max-width: 100%; display: block; overflow-x: auto; }
  th, td { border: 1px solid rgba(128,128,128,0.4); padding: 0.25em 0.5em; vertical-align: top; }
  .formula, .ltx_equation { overflow-x: auto; margin: 0.8em 0; }
  ol.references li, .ltx_bibitem { font-size: 0.9em; margin-bottom: 0.35em; }
  .ltx_tag_section, .ltx_tag_subsection { margin-right: 0.4em; }
`;

export function buildSyntheticBook(input: { title: string; authors: string[]; sections: SyntheticSection[] }): FoliateBook {
  const urls = new Map<number, string>();
  const markup = input.sections.map((section) =>
    sanitizeBookMarkup(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(section.title)}</title><style>${BASE_CSS}</style></head><body>${section.html}</body></html>`,
      "text/html"
    )
  );
  // Every element id → the section that holds it, for links between sections.
  const idToIndex = new Map<string, number>();
  markup.forEach((html, index) => {
    for (const match of html.matchAll(/\sid="([^"]+)"/g)) if (!idToIndex.has(match[1])) idToIndex.set(match[1], index);
  });

  const sections = markup.map((html, index) => ({
    id: index,
    linear: "yes",
    size: html.length,
    load: () => {
      let url = urls.get(index);
      if (!url) {
        url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
        urls.set(index, url);
      }
      return url;
    },
    unload: () => {
      const url = urls.get(index);
      if (url) URL.revokeObjectURL(url);
      urls.delete(index);
    },
    createDocument: async () => new DOMParser().parseFromString(html, "text/html"),
  }));

  const splitTOCHref = (href: string): [string | number, string | null] => {
    const [path, fragment] = href.split("#");
    return [path === "" ? -1 : Number(path), fragment ?? null];
  };

  return {
    metadata: { title: input.title, author: input.authors },
    dir: "ltr",
    toc: input.sections.map((section, index) => ({ label: section.title, href: `${index}#${section.id}` })),
    sections,
    splitTOCHref,
    getTOCFragment: (doc, id) => doc.getElementById(id),
    resolveHref: (href) => {
      const [path, fragment] = splitTOCHref(href);
      const index = typeof path === "number" && path >= 0 ? path : fragment ? idToIndex.get(fragment) : undefined;
      if (index === undefined || Number.isNaN(index)) return null;
      return { index, anchor: (doc: Document) => (fragment ? doc.getElementById(fragment) ?? 0 : 0) };
    },
    isExternal: (uri) => /^(https?|mailto):/i.test(uri),
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);
}
