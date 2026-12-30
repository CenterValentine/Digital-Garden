/**
 * The cleaner for a theme's own HTML: the top band and the background
 * (PUBLISHED-THEMES-PLAN §6). No scripts, no form fields, nothing loaded from
 * another site. Runs on save, on publish and when the page is shown.
 */
import createDOMPurify, { type WindowLike } from "dompurify";
import { JSDOM } from "jsdom";
import { cleanCss } from "./clean-css";
import { BAND_PARTS, LIMITS } from "./contract";
import type { ThemeNote } from "./resolve";

const themeWindow = new JSDOM("").window;
const purifier = createDOMPurify(themeWindow as unknown as WindowLike);

/** A link the visitor can follow: another page, a mail address, or a place on this one. */
export const SAFE_LINK = /^(https?:\/\/|mailto:|\/(?!\/)|#)/i;
const OWN_IMAGE = /^\/theme-media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Form fields could collect a visitor's details; the rest run code or load from elsewhere. */
const FORBID_TAGS = [
  "form", "input", "button", "select", "option", "textarea", "label", "fieldset", "iframe", "object", "embed",
  "video", "audio", "source", "track", "picture", "link", "meta", "base", "use", "image", "feimage", "foreignobject",
  "animate", "animatemotion", "animatetransform", "set", "portal", "dialog", "template", "slot",
];
const FORBID_ATTR = ["action", "formaction", "ping", "srcset", "background", "poster", "contenteditable", "autofocus", "popover", "popovertarget", "data-block-type"];

let notes: ThemeNote[] = [];
let notePart = "HTML";
let sealed = false;
const removed = (message: string) => {
  if (!notes.some((note) => note.message === message)) notes.push({ level: "removed", part: notePart, message });
};

purifier.addHook("uponSanitizeAttribute", (node, data) => {
  const name = data.attrName;
  const value = data.attrValue;
  if (name === "style") {
    const cleaned = cleanCss(`a{${value}}`, { scope: "", part: notePart, sealed });
    notes.push(...cleaned.notes);
    data.attrValue = cleaned.css.replace(/^a\{/, "").replace(/\}$/, "");
    if (!data.attrValue) data.keepAttr = false;
    return;
  }
  const drop = (why: string) => {
    data.keepAttr = false;
    removed(why);
  };
  if ((name === "href" || name === "xlink:href") && !SAFE_LINK.test(value.trim())) {
    drop("A link with an address that isn't a page or a mail address was removed.");
  } else if (name === "src" && !OWN_IMAGE.test(value.trim())) {
    drop("Pictures must be uploaded to this site. One from somewhere else was removed.");
  } else if (/url\s*\(/i.test(value) && !/^url\(#[A-Za-z_][\w-]*\)$/.test(value.trim())) {
    drop(`An address in "${name}" was removed.`);
  }
});

purifier.addHook("afterSanitizeAttributes", (node) => {
  if (node.nodeName === "A" && /^https?:/i.test(node.getAttribute("href") ?? "")) {
    node.setAttribute("rel", "noopener noreferrer");
  }
});

export interface CleanedHtml {
  html: string;
  /** Taken from `<style>` elements, cleaned. Only the background keeps one. */
  css: string;
  notes: ThemeNote[];
}

export function cleanThemeHtml(input: string, kind: "band" | "background"): CleanedHtml {
  const part = kind === "band" ? "top band" : "background";
  if (!input.trim()) return { html: "", css: "", notes: [] };
  if (input.length > LIMITS.htmlLength) {
    return { html: "", css: "", notes: [{ level: "removed", part, message: `The HTML is over ${LIMITS.htmlLength} characters.` }] };
  }
  notes = [];
  notePart = part;
  sealed = kind === "background";

  // The background is a page of its own, so it may carry styles. The band's CSS
  // goes in the theme's CSS, where it is scoped to the page.
  const source = new themeWindow.DOMParser().parseFromString(input, "text/html");
  const styles = Array.from(source.querySelectorAll("style"));
  const styleText = styles.map((style) => style.textContent ?? "").join("\n");
  styles.forEach((style) => style.remove());
  let css = "";
  if (styleText.trim()) {
    if (kind === "background") {
      const cleaned = cleanCss(styleText, { scope: "", part, sealed: true });
      css = cleaned.css;
      notes.push(...cleaned.notes);
    } else {
      removed("A <style> in the band was removed. Put its rules in the theme's CSS.");
    }
  }

  const before = source.querySelectorAll("form,input,button,select,textarea").length;
  if (before) removed("Form fields and buttons were removed: a theme can't collect anything from visitors.");
  if (source.querySelector("script") || /\son[a-z]+\s*=/i.test(input)) removed("Scripts were removed.");
  if (source.querySelector("iframe,object,embed,video,audio")) removed("Frames and media players were removed.");

  const html = purifier.sanitize(source.body.innerHTML, {
    ADD_TAGS: Object.keys(BAND_PARTS),
    FORBID_TAGS,
    FORBID_ATTR,
    ALLOW_DATA_ATTR: true,
  });
  return { html: html.trim(), css, notes: [...notes] };
}
