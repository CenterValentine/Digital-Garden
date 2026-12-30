/**
 * What a saved theme may hold, and the limits on it
 * (PUBLISHED-THEMES-PLAN §4). The Design dialog, the warnings, the cleaner and
 * the AI tools all read this file, so they can't disagree.
 *
 * Three levels: a FIXED limit is enforced, a GUIDED one only warns, and
 * everything else is open. Client-safe: no Node, no database.
 */
import { z } from "zod";
import { PAGE_KINDS } from "./parts";
import { THEME_IDS } from "./types";

const NEWSREADER = 'var(--font-newsreader), Georgia, "Times New Roman", serif';

/** Only fonts the app hosts: loading others would tell their host about each visitor. */
export const THEME_FONTS = {
  sans: { label: "Geist", stack: "var(--font-geist-sans), system-ui, sans-serif", reading: true },
  serif: { label: "Newsreader", stack: NEWSREADER, reading: true },
  georgia: { label: "Georgia", stack: 'Georgia, "Times New Roman", serif', reading: true },
  system: { label: "Device font", stack: "system-ui, sans-serif", reading: true },
  mono: { label: "JetBrains Mono", stack: "var(--font-jetbrains-mono), ui-monospace, monospace", reading: false },
  hand: { label: "Caveat", stack: "var(--font-caveat), cursive", reading: false },
} as const;
export type FontId = keyof typeof THEME_FONTS;
export const FONT_IDS = Object.keys(THEME_FONTS) as [FontId, ...FontId[]];

/** `guide` is the range that reads well (warns outside); `hard` is what is accepted at all. */
export const THEME_SIZES = {
  bodySize: { label: "Text size", unit: "px", guide: [16, 21], hard: [12, 28], step: 1 },
  lineHeight: { label: "Line spacing", unit: "", guide: [1.5, 1.8], hard: [1.1, 2.4], step: 0.05 },
  column: { label: "Column width", unit: "px", guide: [560, 760], hard: [360, 1100], step: 20 },
  titleSize: { label: "Title size", unit: "px", guide: [28, 56], hard: [18, 120], step: 2 },
} as const;
export type SizeId = keyof typeof THEME_SIZES;

/** The colors the dialog offers, in its order. Every other role can be set through `colors` too. */
export const COLOR_LABELS = {
  bg: "Background",
  title: "Titles",
  heading: "Headings",
  body: "Text",
  soft: "Introductions",
  faint: "Dates and labels",
  link: "Links",
  line: "Divider lines",
  quoteLine: "Quote line",
  card: "Cards",
  codeBg: "Code background",
  thBg: "Table header",
} as const;

export const COLOR_KEYS = [
  "bg", "ink", "title", "heading", "body", "soft", "muted", "subtle", "faint",
  "card", "cardHover", "well", "chip", "line", "lineMid", "lineStrong",
  "link", "linkHover", "quoteLine", "quoteInk", "codeBg", "codeInk",
  "preBg", "preLine", "rule", "tableLine", "thBg", "thInk",
] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];

export const BAND_ARRANGEMENTS = {
  theme: "The theme's own",
  split: "Name left, links right",
  centered: "Centered",
  none: "No top band",
} as const;
export type BandArrangement = keyof typeof BAND_ARRANGEMENTS;

export const LAYER_ATTACH = {
  fixed: "Stays put as the page scrolls",
  top: "At the top of the page",
  repeat: "Repeats down the page",
} as const;
export type LayerAttach = keyof typeof LAYER_ATTACH;

export const LIMITS = {
  nameLength: 80,
  themesPerSite: 40,
  cssLength: 40_000,
  htmlLength: 20_000,
  layers: 4,
  links: 16,
  imageBytes: 4 * 1024 * 1024,
  imagesPerSite: 60,
  /** A band that stays in view takes this much from every screen. */
  stickyBand: { desktop: 96, phone: 64 },
  /** Hard safety limits for motion. */
  flashesPerSecond: 3,
  hoverMs: [150, 400],
  entranceMs: 800,
  loopSeconds: 8,
} as const;

/** Parts a top band's HTML can place. The server fills them in. */
export const BAND_PARTS = {
  "site-home": "A link home around whatever you put inside it",
  "site-logo": "The logo, linked home",
  "site-name": "The site's name, linked home",
  "site-links": "The site's links, with the current section marked",
  "site-breadcrumbs": "The trail to this page",
  "site-theme-switch": "The light/dark button, when the site offers one",
} as const;
export type BandPart = keyof typeof BAND_PARTS;
/** The ones that give a visitor a way home. */
export const HOME_PARTS: readonly BandPart[] = ["site-home", "site-logo", "site-name", "site-breadcrumbs"];

const color = z
  .string()
  .max(64)
  // Plain color syntax only; the value is written into a style sheet.
  .regex(/^[#a-zA-Z0-9(),.%\s/+-]+$/);
const colors = z.partialRecord(z.enum(COLOR_KEYS), color);
const size = (id: SizeId) => z.number().min(THEME_SIZES[id].hard[0]).max(THEME_SIZES[id].hard[1]);
const imageId = z.uuid();

export const layerSchema = z.object({
  /** Which color mode shows it. */
  mode: z.enum(["both", "light", "dark"]).default("both"),
  image: imageId.optional(),
  /** A narrow crop for phones, where a wide image shows only a slice. */
  phoneImage: imageId.optional(),
  /** A CSS gradient, used when there is no image. */
  gradient: z.string().max(600).optional(),
  attach: z.enum(["fixed", "top", "repeat"]).default("fixed"),
  fit: z.enum(["cover", "contain", "auto"]).default("cover"),
  /** The point of the image that stays visible when it is cropped, in percent. */
  focalX: z.number().min(0).max(100).default(50),
  focalY: z.number().min(0).max(100).default(50),
  opacity: z.number().min(0).max(1).default(1),
});
export type ThemeLayer = z.infer<typeof layerSchema>;

export const linkSchema = z.object({
  kind: z.enum(["section", "item", "url"]),
  /** A section or published article, kept by id so renaming it keeps the link. */
  id: z.string().max(64).optional(),
  url: z.string().max(500).optional(),
  /** Empty: the section's or article's own title. */
  label: z.string().max(60).optional(),
  hidden: z.boolean().optional(),
});
export type NavLinkSetting = z.infer<typeof linkSchema>;

/** The logo and links belong to the site, so changing theme never loses them. */
export const brandSchema = z.object({
  logoLight: imageId.nullish(),
  logoDark: imageId.nullish(),
  links: z.array(linkSchema).max(LIMITS.links).optional(),
});
export type SiteBrand = z.infer<typeof brandSchema>;

const partList = z.array(z.object({ id: z.string().max(20), on: z.boolean() })).max(8);
export const partsSchema = z.object(
  Object.fromEntries(PAGE_KINDS.map((kind) => [kind, partList.optional()])) as Record<
    (typeof PAGE_KINDS)[number],
    z.ZodOptional<typeof partList>
  >,
);

export const themeContentSchema = z.object({
  colors: z.object({ light: colors.default({}), dark: colors.default({}) }).default({ light: {}, dark: {} }),
  fonts: z.object({ body: z.enum(FONT_IDS).optional(), heading: z.enum(FONT_IDS).optional() }).default({}),
  sizes: z
    .object({
      bodySize: size("bodySize").optional(),
      lineHeight: size("lineHeight").optional(),
      column: size("column").optional(),
      titleSize: size("titleSize").optional(),
    })
    .default({}),
  band: z
    .object({
      arrangement: z.enum(["theme", "split", "centered", "none"]).default("theme"),
      sticky: z.boolean().default(false),
      /** The author's own band. Empty: the arrangement above. */
      html: z.string().max(LIMITS.htmlLength).default(""),
    })
    .default({ arrangement: "theme", sticky: false, html: "" }),
  layers: z.array(layerSchema).max(LIMITS.layers).default([]),
  /** The theme's own animations. Visitors who ask for less motion get none either way. */
  motion: z.boolean().default(true),
  css: z.string().max(LIMITS.cssLength).default(""),
  /** Shown behind the page in a sealed frame: no scripts, no clicks. */
  backgroundHtml: z.string().max(LIMITS.htmlLength).default(""),
  /** Waiting to go live with the next Publish. */
  parts: partsSchema.optional(),
  brand: brandSchema.optional(),
});
export type ThemeContent = z.infer<typeof themeContentSchema>;

export const startingThemeSchema = z.enum(THEME_IDS);

export const emptyContent = (): ThemeContent => themeContentSchema.parse({});

/** Stored JSON read back. Anything that no longer fits is dropped, never thrown on a visitor's page. */
export function readContent(value: unknown): ThemeContent {
  const parsed = themeContentSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : emptyContent();
}

export function readBrand(value: unknown): SiteBrand {
  const parsed = brandSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}

/** Lists replace, everything else merges. `null` clears a value back to the starting theme's. */
export function mergeContent(base: ThemeContent, patch: Record<string, unknown>): Record<string, unknown> {
  const merge = (into: unknown, from: unknown): unknown => {
    if (from === null) return undefined;
    if (Array.isArray(from) || typeof from !== "object") return from;
    const target = into && typeof into === "object" && !Array.isArray(into) ? (into as Record<string, unknown>) : {};
    const out: Record<string, unknown> = { ...target };
    for (const [key, value] of Object.entries(from as Record<string, unknown>)) {
      const next = merge(target[key], value);
      if (next === undefined) delete out[key];
      else out[key] = next;
    }
    return out;
  };
  return merge(base, patch) as Record<string, unknown>;
}

/**
 * AIs tend to save "Theme v2" or "backup" copies before a change. Versions are
 * kept already, so a name that only adds a version word to another is refused.
 */
export function isVersionCopyName(name: string, existing: readonly string[]): boolean {
  const strip = (value: string) =>
    value
      .toLowerCase()
      .replace(/\b(v|ver|version|rev)\s*\.?\d+\b|\b(backup|copy|old|new|final|draft|latest)\b|\d{4}-\d{2}-\d{2}|[()\[\]#_.\-]|\b\d+\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const bare = strip(name);
  const plain = name.trim().toLowerCase();
  return existing.some((other) => other.trim().toLowerCase() !== plain && strip(other) === bare);
}
