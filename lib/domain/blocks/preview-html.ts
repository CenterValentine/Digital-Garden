import DOMPurify from "dompurify";

/**
 * Fill a block's editor preview from an HTML string.
 *
 * Preview markup is built from the block's fields, which can come from a shared
 * note, an import or an AI, so it is sanitized before it touches the editor.
 * Assigning `innerHTML` directly in a publishing block fails
 * `pnpm publishing:safety:check`.
 */
export function setPreviewHtml(element: HTMLElement, html: string): void {
  element.innerHTML = DOMPurify.sanitize(html, { ADD_ATTR: ["target"] });
}
