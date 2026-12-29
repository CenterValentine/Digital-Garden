/**
 * The last step before published HTML reaches a visitor.
 *
 * Blocks build their own links and styles from fields an author (or an AI
 * writing for them) fills in, so a `javascript:` link or an injected
 * `position: fixed` could reach the page from any of them. `/u/<site>` pages
 * share an origin with the app, where a script could act as the signed-in
 * visitor. Cleaning the finished HTML in one place covers every block,
 * including ones not written yet. `pnpm publishing:safety:check` attacks every
 * field the schema declares.
 *
 * Unlike svg-sanitizer.ts this keeps the page's own vocabulary: form fields,
 * video frames and link targets.
 */

import createDOMPurify, { type WindowLike } from "dompurify";
import { JSDOM } from "jsdom";

const purifierWindow = new JSDOM("").window;
const purifier = createDOMPurify(purifierWindow as unknown as WindowLike);
const styleProbe = purifierWindow.document.createElement("div");

/** Inline styles may paint and size an element, never move it over the page. */
const STYLE_ALLOWED =
  /^(--[\w-]+|color|opacity|background(-\w+)*|border(-\w+)*|width|height|(min|max)-(width|height)|padding(-\w+)*|text-(align|decoration|transform)|font(-\w+)*|line-height|letter-spacing|white-space|float|display|gap|aspect-ratio|object-fit|vertical-align)$/;

/** The video block's frame is positioned by fixed template styles, not author values. */
const TEMPLATE_POSITIONED = '[data-block-type="videoEmbed"]';

function cleanStyle(value: string): string {
  // Parsed and re-serialized by a CSS engine, so escapes and comments can't hide a property.
  styleProbe.style.cssText = value;
  const style = styleProbe.style;
  for (const name of Array.from(style)) {
    if (!STYLE_ALLOWED.test(name)) style.removeProperty(name);
  }
  return style.cssText;
}

purifier.addHook("uponSanitizeAttribute", (node, data) => {
  if (data.attrName === "style") {
    if (!node.closest?.(TEMPLATE_POSITIONED)) data.attrValue = cleanStyle(data.attrValue);
    if (!data.attrValue) data.keepAttr = false;
  }
  if (data.attrName === "src" && node.nodeName === "IFRAME" && !/^https:\/\//i.test(data.attrValue)) {
    data.keepAttr = false;
  }
});

export function sanitizePublishedHtml(html: string): string {
  return purifier.sanitize(html, {
    ADD_TAGS: ["iframe"],
    ADD_ATTR: ["target", "allow", "allowfullscreen", "frameborder", "contenteditable"],
    // Off: it deletes heading anchors whose text matches a document property ("Links", "Images", "Title").
    SANITIZE_DOM: false,
  });
}
