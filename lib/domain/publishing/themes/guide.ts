/**
 * What an AI needs to know before it designs: page sizes, what it may set,
 * what CSS can reach and what gets removed (PUBLISHED-THEMES-PLAN §4, §7).
 * Built from the theme contract, so it can't disagree with the checks.
 * Pure: the MCP tools and the in-app chat share it.
 */
import {
  BAND_ARRANGEMENTS,
  BAND_PARTS,
  COLOR_KEYS,
  LAYER_ATTACH,
  LIMITS,
  THEME_FONTS,
  THEME_SIZES,
  type FontId,
} from "./contract";
import { PAGE_KINDS, PART_IDS, PART_LABELS } from "./parts";

export const PAGE_SIZES = [
  { screen: "desktop", width: 1280, height: 800, text: 624, beside: "about 328px each side" },
  { screen: "tablet", width: 820, height: 1180, text: 624, beside: "about 98px each side" },
  { screen: "phone", width: 390, height: 844, text: 342, beside: "24px each side" },
] as const;

/** The class names theme CSS can rely on. */
export const STYLE_HOOKS: Record<string, string> = {
  ".pub-band": "the top band",
  ".pub-home, .pub-home-name, .pub-logo": "the link home, its name and logo",
  ".pub-links": "the site's links (the current one has aria-current)",
  ".pub-crumbs": "breadcrumbs",
  ".pub-page": "any page's content",
  ".pub-article-head, .pub-title, .pub-lede, .pub-meta": "an article's heading, introduction and dates",
  ".public-prose": "an article's body: h2, h3, a, strong, blockquote, hr, table, pre, code, img",
  ".pub-directory, .pub-section-page": "directory pages",
  ".pub-hero": "the front page's title and art",
  ".pub-part, .pub-part-title": "one page part and its heading",
  ".pub-secs, .pub-sec, .pub-sec-count": "the list of sections",
  ".pub-row, .pub-row-title, .pub-row-date, .pub-row-note": "article lists",
  ".pub-newest, .pub-newest-cover": "the newest article",
  ".pub-pager": "page numbers",
};

export function themeGuide(): string {
  const fonts = (reading: boolean) =>
    (Object.keys(THEME_FONTS) as FontId[])
      .filter((id) => THEME_FONTS[id].reading === reading)
      .map((id) => `${id} (${THEME_FONTS[id].label})`)
      .join(", ");
  const sizes = Object.entries(THEME_SIZES)
    .map(([id, s]) => `${id}: reads well ${s.guide[0]} to ${s.guide[1]}${s.unit}, accepted ${s.hard[0]} to ${s.hard[1]}`)
    .join("; ");
  const parts = PAGE_KINDS.map(
    (kind) => `${kind}: ${PART_IDS[kind].map((id) => `${id} (${PART_LABELS[kind][id]})`).join(", ")}`,
  ).join("; ");

  return [
    "## Page sizes",
    ...PAGE_SIZES.map((p) => `- ${p.screen} ${p.width}×${p.height}: text column ${p.text}px, ${p.beside}.`),
    "- Page height is unknown, so art never stretches to it: a layer is fixed to the window, sits at the top, or repeats.",
    "- Keep detail out of the text column. On phones there are no sides, so put art at the top or make it fainter.",
    "- Image sizes to generate: 1792×1024 wide, 1024×1792 for phones.",
    "",
    "## What a theme holds (the `patch` and `content` fields)",
    `- colors.light and colors.dark: ${COLOR_KEYS.join(", ")}. The light background must be light and the dark one dark.`,
    `- fonts.body and fonts.heading. Reading fonts: ${fonts(true)}. Display fonts, for titles: ${fonts(false)}.`,
    `- sizes: ${sizes}.`,
    `- band: {arrangement: ${Object.keys(BAND_ARRANGEMENTS).join(" | ")}, sticky: true|false, html}. A sticky band is at most ${LIMITS.stickyBand.desktop}px tall (${LIMITS.stickyBand.phone}px on phones).`,
    `- layers (max ${LIMITS.layers}): {mode: both|light|dark, image | gradient, phoneImage, attach: ${Object.keys(LAYER_ATTACH).join("|")}, fit: cover|contain|auto, focalX, focalY (percent), opacity 0 to 1}. Image ids come from garden_theme_image.`,
    "- css: your own CSS. backgroundHtml: a sealed picture behind the page (CSS and SVG animation only, nothing clickable).",
    "- motion: false turns the starting theme's animations off.",
    `- parts: what each kind of page shows, in order: {section: [{id, on}]}. ${parts}. A directory always lists its sections.`,
    "- brand: {links: [{kind: section|item|url, id, url, label, hidden}]}. Sections are linked already.",
    "Lists (layers, links, a page's parts) replace the whole list; other values merge. null returns a value to the starting theme's.",
    "",
    "## The top band's HTML",
    "Leave it empty to use an arrangement. To design your own, place these and the server fills them in:",
    ...Object.entries(BAND_PARTS).map(([tag, what]) => `- <${tag}> ${what}`),
    "Include a way home (<site-home>, <site-logo>, <site-name> or <site-breadcrumbs>).",
    "The logo is also --site-logo (with --site-logo-ratio) for backgrounds and CSS masks.",
    "",
    "## Classes CSS can reach",
    ...Object.entries(STYLE_HOOKS).map(([selector, what]) => `- ${selector}: ${what}`),
    "",
    "## Removed for safety",
    "Scripts; anything loaded from another site (url() takes only /theme-media/<id>); position: fixed or sticky outside the background; form fields; flashing.",
    "Theme CSS can't restyle designed blocks, the credit or focus outlines.",
    "",
    "## Design rules",
    "Keep body text in a reading font. Links stay underlined or otherwise marked without color alone.",
    "Hover effects 150 to 400ms, entrances up to 800ms, loops 8s or slower. Text must be readable with motion off.",
  ].join("\n");
}

/**
 * Keys the caller sent that the theme doesn't have. A write drops them, so an
 * AI that misspells one must be told, not left to think it worked.
 */
export function ignoredKeys(sent: unknown, kept: unknown, at = ""): string[] {
  if (!sent || typeof sent !== "object") return [];
  if (Array.isArray(sent)) {
    return Array.isArray(kept) ? sent.flatMap((item, i) => ignoredKeys(item, kept[i], `${at}[${i}]`)) : [];
  }
  const have = kept && typeof kept === "object" ? (kept as Record<string, unknown>) : {};
  return Object.entries(sent as Record<string, unknown>).flatMap(([key, value]) => {
    const path = at ? `${at}.${key}` : key;
    if (value === null || value === undefined) return [];
    return key in have ? ignoredKeys(value, have[key], path) : [path];
  });
}
