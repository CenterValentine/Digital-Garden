/**
 * Design problems in a theme. They warn and never block (PUBLISHED-THEMES-PLAN
 * §6); what gets removed is decided by clean-css.ts and clean-html.ts.
 */
import { over, parseColor, scorePair, type Rgb } from "@/lib/design/palettes/contrast";
import { HOME_PARTS, THEME_FONTS, THEME_SIZES, type SizeId, type ThemeContent } from "./contract";
import type { ThemeNote } from "./resolve";
import type { PublishedTheme, ThemeColors } from "./types";

const PAIRS: { key: keyof ThemeColors; label: string; tier: "content" | "fine" }[] = [
  { key: "body", label: "Text", tier: "content" },
  { key: "title", label: "Titles", tier: "content" },
  { key: "heading", label: "Headings", tier: "content" },
  { key: "link", label: "Links", tier: "content" },
  { key: "soft", label: "Introductions", tier: "content" },
  { key: "faint", label: "Dates and labels", tier: "fine" },
];

function contrastNotes(colors: ThemeColors, mode: "light" | "dark"): ThemeNote[] {
  const notes: ThemeNote[] = [];
  let page: Rgb;
  try {
    page = over(parseColor(colors.bg), mode === "light" ? [255, 255, 255] : [0, 0, 0]);
  } catch {
    return notes;
  }
  for (const pair of PAIRS) {
    try {
      const score = scorePair(over(parseColor(colors[pair.key]), page), page, pair.tier);
      if (!score.passes) {
        notes.push({
          level: "warning",
          part: `${mode} ${pair.label.toLowerCase()}`,
          message: `${pair.label} are hard to read on the ${mode} background (contrast ${score.ratio}:1, aim for 4.5:1). Make them ${mode === "light" ? "darker" : "lighter"}.`,
        });
      }
    } catch {
      // resolveTheme already reported a value that isn't a color.
    }
  }
  return notes;
}

export function themeWarnings(theme: PublishedTheme, content: ThemeContent): ThemeNote[] {
  const notes = [...contrastNotes(theme.light, "light"), ...contrastNotes(theme.dark, "dark")];
  const warn = (part: string, message: string) => notes.push({ level: "warning", part, message });

  for (const id of Object.keys(THEME_SIZES) as SizeId[]) {
    const value = content.sizes[id];
    const { label, unit, guide } = THEME_SIZES[id];
    if (value !== undefined && (value < guide[0] || value > guide[1])) {
      warn(label.toLowerCase(), `${label} ${value}${unit} is outside ${guide[0]}${unit} to ${guide[1]}${unit}, which reads comfortably on phones and desktops.`);
    }
  }

  const body = content.fonts.body;
  if (body && !THEME_FONTS[body].reading) {
    warn("text font", `${THEME_FONTS[body].label} suits titles better than pages of text.`);
  }

  for (const [index, layer] of content.layers.entries()) {
    if (layer.image && layer.opacity > 0.35) {
      warn(`background ${index + 1}`, "A strong picture behind the text can make it hard to read. Check the preview, or lower its opacity.");
    }
    if (layer.image && !layer.phoneImage && layer.fit === "cover") {
      warn(`background ${index + 1}`, "Phones show only a narrow slice of a wide picture. Add a phone version, or check the focal point.");
    }
  }

  const band = content.band.html.trim();
  if (band && !HOME_PARTS.some((part) => new RegExp(`<${part}[\\s>/]`, "i").test(band))) {
    warn(
      "top band",
      /<a[\s>]/i.test(band)
        ? "Your band has a link but no way home the app recognizes. Put the home link inside <site-home>."
        : "Your band has no way home. Add <site-home>, <site-logo> or <site-name>.",
    );
  }
  return notes;
}
