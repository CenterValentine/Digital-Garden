"use client";

/**
 * External-link actions — links in the editor open on click, and resting the
 * pointer on one shows a small bar with the address plus Copy and Open.
 *
 * The Link mark is configured `openOnClick: false` (a click must not hijack
 * the caret while editing), which left plain URLs inert: nothing opened them
 * and nothing offered the address. This plugin replaces that with two
 * deliberate affordances:
 *
 *  - Click opens the link in a new tab — the same click rule wiki-links
 *    follow. A click that ends a text selection (shift-click, drag) does not
 *    open anything, so selecting across a link still works.
 *  - Hover shows the address with one-click Copy and Open. It is shown on
 *    read-only surfaces too: copying an address is useful anywhere.
 *
 * Read-only surfaces already open links natively (the anchor has
 * target=_blank), so the click handler only acts on an EDITABLE view —
 * handling both would open every link twice.
 *
 * This is a plugin-only Extension (no Node/Mark), so it needs no Server*
 * variant and no schema-version bump. The popover is plain DOM: it is two
 * buttons and a line of text, not worth a React root.
 */

import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import tippy, { type Instance as TippyInstance } from "tippy.js";

const SHOW_DELAY_MS = 300;
// Grace period after the pointer leaves the link, long enough to cover the
// walk to the bar (it is longer than the wiki-link chooser's 220ms: the
// bar's target, Copy, is the whole point of the hover).
const HIDE_DELAY_MS = 450;
const COPIED_FLASH_MS = 1500;
const OPENABLE_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

export const externalLinkHoverPluginKey = new PluginKey("externalLinkHover");

/** The anchor under an event target, if it belongs to this editor's content. */
function anchorFrom(target: EventTarget | null, root: HTMLElement): HTMLAnchorElement | null {
  const el = target instanceof Element ? target.closest("a[href]") : null;
  return el instanceof HTMLAnchorElement && root.contains(el) ? el : null;
}

/** The link's stored address, or null when it is not one we will open. */
function safeHref(anchor: Element): string | null {
  const href = anchor.getAttribute("href");
  if (!href) return null;
  try {
    const url = new URL(href, window.location.href);
    return OPENABLE_PROTOCOLS.has(url.protocol) ? href : null;
  } catch {
    return null;
  }
}

function openHref(href: string): void {
  if (/^(mailto|tel):/i.test(href)) {
    window.location.href = href;
    return;
  }
  window.open(href, "_blank", "noopener,noreferrer");
}

/** What people want on the clipboard: the address, not the `mailto:` scheme. */
function copyableText(href: string): string {
  return href.replace(/^(mailto|tel):/i, "");
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Clipboard API refused (insecure context / permissions) — legacy path.
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** A 12px stroke icon from one or more path strings (lucide geometry). */
function svgIcon(paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

// The paper (sheet-behind-a-sheet) glyph for Copy — deliberately not a chain
// link: the thing being copied is the address, and the link icon reads as
// "make a link". The check confirms the copy.
const PAPER_ICON = ["M8 8h11a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z", "M4 16V4a1 1 0 0 1 1-1h11"];
const CHECK_ICON = ["M20 6 9 17l-5-5"];

function createExternalLinkHoverPlugin(): Plugin {
  return new Plugin({
    key: externalLinkHoverPluginKey,

    props: {
      // Editable surfaces only — read-only anchors open natively.
      handleClick(view, _pos, event) {
        if (!view.editable || event.button !== 0 || event.shiftKey) return false;
        const anchor = anchorFrom(event.target, view.dom);
        if (!anchor) return false;
        // The end of a drag-selection is not a click on the link.
        const selection = window.getSelection();
        if (selection && !selection.isCollapsed) return false;
        const href = safeHref(anchor);
        if (!href) return false;
        openHref(href);
        return false; // let the caret land as usual
      },
    },

    view(editorView) {
      let popup: TippyInstance | null = null;
      let anchor: HTMLAnchorElement | null = null;
      let showTimer: number | null = null;
      let hideTimer: number | null = null;
      let copiedTimer: number | null = null;
      let overPopup = false;

      const bar = document.createElement("div");
      bar.className = "link-view-chooser external-link-bar";

      const address = document.createElement("span");
      address.className = "external-link-bar-url";

      const makeButton = (label: string, title: string) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "external-link-bar-button";
        button.textContent = label;
        button.title = title;
        // The BubbleMenu rule: never steal focus from the editor.
        button.addEventListener("mousedown", (event) => event.preventDefault());
        return button;
      };

      const copyButton = makeButton("", "Copy link address");
      copyButton.classList.add("external-link-bar-button--icon");
      copyButton.setAttribute("aria-label", "Copy link address");
      const showCopyIcon = (icon: string[]) => copyButton.replaceChildren(svgIcon(icon));
      showCopyIcon(PAPER_ICON);
      const openButton = makeButton("Open", "Open in a new tab");
      bar.append(address, copyButton, openButton);

      const resetCopyLabel = () => {
        if (copiedTimer !== null) window.clearTimeout(copiedTimer);
        copiedTimer = null;
        showCopyIcon(PAPER_ICON);
        copyButton.title = "Copy link address";
        copyButton.removeAttribute("data-copied");
      };

      copyButton.addEventListener("click", () => {
        const href = anchor ? safeHref(anchor) : null;
        if (!href) return;
        void writeClipboard(copyableText(href)).then((ok) => {
          showCopyIcon(ok ? CHECK_ICON : PAPER_ICON);
          copyButton.title = ok ? "Copied" : "Copy failed";
          if (ok) copyButton.setAttribute("data-copied", "true");
          if (copiedTimer !== null) window.clearTimeout(copiedTimer);
          copiedTimer = window.setTimeout(resetCopyLabel, COPIED_FLASH_MS);
        });
      });

      openButton.addEventListener("click", () => {
        const href = anchor ? safeHref(anchor) : null;
        if (href) openHref(href);
        hide();
      });

      bar.addEventListener("mouseenter", () => {
        overPopup = true;
        if (hideTimer !== null) window.clearTimeout(hideTimer);
      });
      bar.addEventListener("mouseleave", () => {
        overPopup = false;
        scheduleHide();
      });

      const clearTimers = () => {
        if (showTimer !== null) window.clearTimeout(showTimer);
        if (hideTimer !== null) window.clearTimeout(hideTimer);
        showTimer = null;
        hideTimer = null;
      };

      function hide() {
        clearTimers();
        popup?.hide();
        anchor = null;
      }

      function scheduleHide() {
        if (hideTimer !== null) window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => {
          if (!overPopup) hide();
        }, HIDE_DELAY_MS);
      }

      const show = (el: HTMLAnchorElement) => {
        const href = safeHref(el);
        if (!href) return;
        anchor = el;
        address.textContent = copyableText(href);
        address.title = href;
        resetCopyLabel();
        if (!popup) {
          popup = tippy(document.body, {
            getReferenceClientRect: () => el.getBoundingClientRect(),
            appendTo: () => document.body,
            content: bar,
            trigger: "manual",
            interactive: true,
            placement: "top-start",
            // Nearly flush with the link so there is almost no dead space to
            // cross; the rest of the walk is covered by HIDE_DELAY_MS, and
            // entering the bar cancels the hide. (interactiveBorder would be
            // inert here — tippy only applies it to hover-triggered poppers.)
            offset: [0, 2],
            animation: false,
            hideOnClick: false,
            theme: "link-view-chooser",
          });
        } else {
          popup.setProps({ getReferenceClientRect: () => el.getBoundingClientRect() });
        }
        popup.show();
      };

      const onMouseOver = (event: MouseEvent) => {
        const el = anchorFrom(event.target, editorView.dom);
        if (!el) return;
        if (hideTimer !== null) {
          window.clearTimeout(hideTimer);
          hideTimer = null;
        }
        if (anchor === el && popup?.state.isVisible) return;
        if (showTimer !== null) window.clearTimeout(showTimer);
        showTimer = window.setTimeout(() => show(el), SHOW_DELAY_MS);
      };

      const onMouseOut = (event: MouseEvent) => {
        const el = anchorFrom(event.target, editorView.dom);
        if (!el) return;
        const to = event.relatedTarget as Node | null;
        if (to && el.contains(to)) return;
        if (showTimer !== null) {
          window.clearTimeout(showTimer);
          showTimer = null;
        }
        if (anchor === el) scheduleHide();
      };

      const insidePopup = (target: EventTarget | null) => target instanceof Node && bar.contains(target);

      const onDocMouseDown = (event: MouseEvent) => {
        if (popup?.state.isVisible && !insidePopup(event.target)) hide();
      };
      const onKeyDown = () => {
        if (popup?.state.isVisible) hide();
      };
      const onScroll = (event: Event) => {
        if (popup?.state.isVisible && !insidePopup(event.target)) hide();
      };

      editorView.dom.addEventListener("mouseover", onMouseOver);
      editorView.dom.addEventListener("mouseout", onMouseOut);
      document.addEventListener("mousedown", onDocMouseDown, true);
      editorView.dom.addEventListener("keydown", onKeyDown);
      window.addEventListener("scroll", onScroll, true);

      return {
        destroy() {
          clearTimers();
          if (copiedTimer !== null) window.clearTimeout(copiedTimer);
          editorView.dom.removeEventListener("mouseover", onMouseOver);
          editorView.dom.removeEventListener("mouseout", onMouseOut);
          document.removeEventListener("mousedown", onDocMouseDown, true);
          editorView.dom.removeEventListener("keydown", onKeyDown);
          window.removeEventListener("scroll", onScroll, true);
          popup?.destroy();
          popup = null;
        },
      };
    },
  });
}

export const ExternalLinkHover = Extension.create({
  name: "externalLinkHover",
  addProseMirrorPlugins() {
    return [createExternalLinkHoverPlugin()];
  },
});
