/**
 * Everything in a theme that a visitor will receive, cleaned. Used on save (to
 * say what was removed), on publish (to freeze it) and again when the page is
 * shown, so a rule added later also protects themes published before it.
 */
import { CLEANER_VERSION, cleanCss, cleanGradient } from "../clean-css";
import { cleanThemeHtml } from "../clean-html";
import type { ThemeContent } from "../contract";
import type { ThemeNote } from "../resolve";

export interface CleanTheme {
  content: ThemeContent;
  notes: ThemeNote[];
  /** The author's CSS, scoped to the page. */
  css: string;
  /** The band's HTML, parts still unfilled. */
  band: string;
  /** A whole page for the sealed background frame, or empty. */
  backgroundDocument: string;
}

const cache = new Map<string, CleanTheme>();

function frameDocument(html: string, css: string): string {
  if (!html && !css) return "";
  return [
    '<!doctype html><html><head><meta charset="utf-8"><style>',
    "html,body{margin:0;height:100%;overflow:hidden;background:transparent}",
    css,
    "@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}",
    "</style></head><body>",
    html,
    "</body></html>",
  ].join("");
}

export function cleanTheme(content: ThemeContent): CleanTheme {
  const key = `${CLEANER_VERSION}:${JSON.stringify(content)}`;
  const known = cache.get(key);
  if (known) return known;

  const notes: ThemeNote[] = [];
  const styles = cleanCss(content.css);
  const band = cleanThemeHtml(content.band.html, "band");
  const background = cleanThemeHtml(content.backgroundHtml, "background");
  notes.push(...styles.notes, ...band.notes, ...background.notes);

  const layers = content.layers.map((layer, index) => {
    if (!layer.gradient) return layer;
    const gradient = cleanGradient(layer.gradient);
    if (!gradient) {
      notes.push({ level: "removed", part: `background ${index + 1}`, message: "Only a CSS gradient can be used there." });
    }
    return { ...layer, gradient: gradient ?? undefined };
  });

  const result: CleanTheme = {
    content: { ...content, layers },
    notes,
    css: styles.css,
    band: band.html,
    backgroundDocument: frameDocument(background.html, background.css),
  };
  // Small: a site has one live theme and a handful of drafts.
  if (cache.size > 100) cache.clear();
  cache.set(key, result);
  return result;
}
