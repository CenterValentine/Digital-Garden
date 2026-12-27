/**
 * A palette is DATA: the color variables for one look, in both modes.
 *
 * Components never name a palette. They read CSS variables, and
 * scripts/generate-palettes.ts writes each palette's values into
 * app/palettes.generated.css under `html[data-palette="<id>"]`. Adding a look
 * is adding a file here; the pair gate (scripts/validate-palettes.ts) refuses
 * it until every text/background pair clears the contrast floor.
 */

/** CSS variable names without the leading `--`, mapped to their values. */
export type PaletteVars = Record<string, string>;

/**
 * The places text can sit. A surface sets its own background and re-points the
 * ink roles for everything inside it, so text takes its color from where it
 * is, never from a per-mode pair chosen at each call site.
 */
export const SURFACES = [
  "base", // the page
  "raised", // cards, panels
  "sunken", // wells, inputs, code
  "chrome", // toolbars, sidebars, headers
  "overlay", // menus, dialogs, popovers
  "selected", // the current row, tab or item
  "accent", // filled buttons, badges
  "warning", // notices
  "brand", // a gold-tinted highlight: the item that is open in the pane
] as const;
export type Surface = (typeof SURFACES)[number];

/** One surface in one mode. Every color is a plain CSS color string. */
export interface SurfaceSpec {
  /** Must be opaque: a translucent fill makes the final color depend on what is behind it. */
  bg: string;
  /** Default text on this surface. */
  ink: string;
  /** Secondary text. Clears the same floor as `ink`: "muted" is not "faint". */
  muted: string;
  /** Links and emphasis. Clears the same floor as `ink`. */
  accent: string;
  /** The palette's signature color as TEXT (Classic: gold). Clears the same floor as `ink`; fills and borders use the raw brand variables. */
  brand: string;
  /** Destructive and error text (not a fill: fills use destructive-fill). Clears the same floor as `ink`. */
  danger: string;
  /** Headings. */
  heading: string;
  /** A decorative divider. May be translucent. Not text, not gated. */
  hairline: string;
  /** The visible edge of a control: at least 3:1 against `bg`. */
  edge: string;
}

export type SurfaceSet = Record<Surface, SurfaceSpec>;

/**
 * Two translucent veils for hover (`wash-1`) and pressed (`wash-2`) states, laid
 * over any surface. They are palette DATA, not "ink at some opacity", because the
 * safe direction depends on the ground: a mid-tone dark ground (Classic dark) can
 * only be veiled toward black, while a near-black ground (Thinketh) veils toward
 * white. The gate proves every ink still clears the floor over both veils on every
 * surface in WASH_SURFACES, so a hover state can never fall under it.
 */
export type WashSet = readonly [hover: string, pressed: string];

/** The surfaces a hover or pressed veil may sit on. Filled accent/warning surfaces change by shade, not veil. */
export const WASH_SURFACES = ["base", "raised", "sunken", "chrome", "overlay", "selected"] as const satisfies readonly Surface[];

export interface Palette {
  /** Value of `data-palette` on <html>. Lowercase, kebab-case. */
  id: string;
  /** Shown in Settings → Appearance. */
  label: string;
  description: string;
  /**
   * Palettes that share one look are offered as ONE choice with an accent row.
   * Omit it and the palette stands alone (its family is its own id).
   */
  family?: string;
  /** The swatch shown in the accent row: the accent's own color in each mode. */
  accent?: { label: string; light: string; dark: string };
  /**
   * The id of a palette this one is a small change from. Only the generated CSS
   * uses it: the base's variables are written once for both, and this palette
   * writes just the ones it changes. The values here are still complete, so the
   * pair gate checks it exactly like any other palette.
   */
  extends?: string;
  /** Applies in light mode (and, unless overridden, in dark mode too). */
  light: PaletteVars;
  /** Applies on top of `light` when `html` has the `dark` class. */
  dark: PaletteVars;
  /** Surface roles, in both modes. Every surface and every field is required. */
  surfaces: { light: SurfaceSet; dark: SurfaceSet };
  /** Hover and pressed veils, per mode. See WashSet. */
  washes: { light: WashSet; dark: WashSet };
  /**
   * Only Classic sets this. A dark map that omits a key silently inherits the
   * light value, which is how a dark surface ends up with light-theme ink.
   * New palettes must define identical light and dark keys.
   */
  partialDark?: boolean;
  /**
   * `"<mode>:<fg>/<bg>"` pairs that fail the floor today. The gate fails if a
   * listed pair starts passing, and if any unlisted pair fails, so this list
   * only ever shrinks. Empty for every palette except Classic.
   */
  knownFailures: string[];
}
