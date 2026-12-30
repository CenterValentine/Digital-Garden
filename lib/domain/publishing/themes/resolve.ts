/**
 * A saved theme turned into what a page needs: the starting theme with the
 * author's choices on top, and the CSS for them. Pure and client-safe, so the
 * dialog previews with the same code the server renders with.
 *
 * The author's own CSS is not handled here; clean-css.ts does that.
 */
import { parseColor } from "@/lib/design/palettes/contrast";
import { themeCss } from "./css";
import { THEME_FONTS, type ThemeContent, type ThemeLayer } from "./contract";
import { STARTING_THEMES } from "./starting";
import type { PublishedTheme, ThemeColors, ThemeId } from "./types";

export interface ThemeNote {
  /** Removed for safety or because it can't work, or only a design warning. */
  level: "removed" | "warning";
  part: string;
  message: string;
}

export const themeImageUrl = (id: string) => `/theme-media/${id}`;

function brightness(value: string): number | null {
  try {
    const [r, g, b] = parseColor(value).rgb;
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  } catch {
    return null;
  }
}

function colorsFor(base: ThemeColors, over: Partial<Record<keyof ThemeColors, string>>, mode: "light" | "dark", notes: ThemeNote[]): ThemeColors {
  const out = { ...base };
  for (const [key, value] of Object.entries(over) as [keyof ThemeColors, string][]) {
    const level = brightness(value);
    if (level === null) {
      notes.push({ level: "removed", part: `${mode} ${key}`, message: `"${value}" isn't a color.` });
      continue;
    }
    // Designed blocks pick their colors by mode, so light stays light and dark stays dark.
    if (key === "bg" && (mode === "light" ? level < 0.55 : level > 0.3)) {
      notes.push({
        level: "removed",
        part: `${mode} background`,
        message: `The ${mode} version needs a ${mode} background, or blocks on the page stop being readable.`,
      });
      continue;
    }
    out[key] = value;
  }
  // A page color set without its family keeps the pair readable together.
  if (over.body && !over.ink) out.ink = out.body;
  if (over.title && !over.heading) out.heading = out.title;
  return out;
}

/** The starting theme with this theme's colors and fonts. */
export function resolveTheme(startingTheme: ThemeId, content: ThemeContent): { theme: PublishedTheme; notes: ThemeNote[] } {
  const base = STARTING_THEMES[startingTheme] ?? STARTING_THEMES.classic;
  const notes: ThemeNote[] = [];
  const font = (id: ThemeContent["fonts"]["body"], fallback: string | undefined) => (id ? THEME_FONTS[id].stack : fallback);
  return {
    theme: {
      ...base,
      light: colorsFor(base.light, content.colors.light, "light", notes),
      dark: colorsFor(base.dark, content.colors.dark, "dark", notes),
      fonts: {
        body: font(content.fonts.body, base.fonts?.body),
        heading: font(content.fonts.heading, base.fonts?.heading),
      },
    },
    notes,
  };
}

const LAYER_SCOPE = { both: ".public-route", light: "html:not(.dark) .public-route", dark: ".dark .public-route" };

/** `gradient` must already be cleaned; an image id is a UUID by the schema. */
function layerCss(layer: ThemeLayer, index: number): string {
  const image = layer.image ? `url("${themeImageUrl(layer.image)}")` : layer.gradient;
  if (!image) return "";
  const at = `${LAYER_SCOPE[layer.mode]} .pub-layer-${index}`;
  const size = layer.fit === "auto" || layer.attach === "repeat" ? "auto" : layer.fit;
  const rules = [
    "display:block",
    `position:${layer.attach === "fixed" ? "fixed" : "absolute"}`,
    layer.attach === "top" ? "inset:0 0 auto 0;height:100vh" : "inset:0",
    `background-image:${image}`,
    `background-repeat:${layer.attach === "repeat" ? "repeat" : "no-repeat"}`,
    `background-position:${layer.focalX}% ${layer.focalY}%`,
    `background-size:${size}`,
    `opacity:${layer.opacity}`,
  ];
  const phone = layer.phoneImage
    ? `@media (max-width:640px){${at}{background-image:url("${themeImageUrl(layer.phoneImage)}")}}`
    : "";
  return `${at}{${rules.join(";")}}${phone}`;
}

/** Sizes, background layers and motion. `logo` holds the site's own logo files. */
export function contentCss(content: ThemeContent, logo?: { light?: string | null; dark?: string | null; ratio?: number }): string {
  const { sizes } = content;
  const css: string[] = [];
  // Three times the class, so these win over a starting theme's own rules.
  const at = ".public-route.public-route.public-route";

  const prose: string[] = [];
  if (sizes.bodySize) prose.push(`font-size:${sizes.bodySize}px`);
  if (sizes.lineHeight) prose.push(`line-height:${sizes.lineHeight}`);
  if (prose.length) css.push(`${at} .public-prose{${prose.join(";")}}`);
  // 3rem is the page's side padding, so the number is the width of the text.
  if (sizes.column) css.push(`${at} :is(.pub-article,.pub-directory){max-width:calc(${sizes.column}px + 3rem)}`);
  if (sizes.titleSize) {
    css.push(`${at} :is(.pub-article .pub-title,.pub-head .pub-title){font-size:clamp(${Math.round(sizes.titleSize * 0.72)}px,6vw,${sizes.titleSize}px)}`);
  }

  content.layers.forEach((layer, index) => {
    const rules = layerCss(layer, index);
    if (rules) css.push(rules);
  });

  if (logo?.light) {
    css.push(`${at}{--site-logo:url("${themeImageUrl(logo.light)}");--site-logo-ratio:${logo.ratio ?? 1}}`);
    if (logo.dark) css.push(`.dark ${at}{--site-logo:url("${themeImageUrl(logo.dark)}")}`);
  }

  if (!content.motion) css.push(`${at} *,${at} *::before,${at} *::after{animation:none!important;transition:none!important}`);
  return css.join("");
}

/** Added after everything else, so no theme can undo them. */
export const FIXED_CSS = [
  ".public-route :focus-visible{outline:2px solid var(--pub-link)!important;outline-offset:2px!important}",
  "@media (prefers-reduced-motion:reduce){.public-route *,.public-route *::before,.public-route *::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}",
].join("");

/** Colors, fonts, sizes and layers as one style sheet. */
export function resolvedCss(
  theme: PublishedTheme,
  content: ThemeContent,
  logo?: { light?: string | null; dark?: string | null; ratio?: number },
): string {
  return themeCss(theme) + contentCss(content, logo);
}
