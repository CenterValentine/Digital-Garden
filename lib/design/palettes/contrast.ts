/**
 * The one definition of "readable" for the whole app.
 *
 * Imported by the palette gate (scripts/validate-palettes.ts) and by the color
 * census (tests/e2e/census/shared.ts), so a palette and a rendered screen are
 * judged by identical numbers. Standard:
 * docs/notes-feature/work-tracking/THEMES-PLAN.md → "Contrast standard".
 *
 *   - WCAG 2.2: 4.5:1 for ALL text. No large-text exemption.
 *   - APCA floor: |Lc| ≥ 45 for content text, ≥ 30 for fine print.
 *     Lc 75 for prose is advisory only and never gates (style comes first).
 */
import { APCAcontrast, sRGBtoY } from "apca-w3";
import { parse, rgb as toRgb } from "culori";

export const WCAG_TEXT_MIN = 4.5;
export const APCA_CONTENT_MIN = 45;
export const APCA_FINE_MIN = 30;

export type Rgb = [number, number, number];

function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function wcagRatio(fg: Rgb, bg: Rgb): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function apcaLc(fg: Rgb, bg: Rgb): number {
  return Number(APCAcontrast(sRGBtoY(fg), sRGBtoY(bg)));
}

export interface Rgba {
  rgb: Rgb;
  alpha: number;
}

/** Parses any CSS color a palette uses (hex, rgb(), rgba(), `transparent`). */
export function parseColor(value: string): Rgba {
  const v = value.trim();
  if (v === "transparent") return { rgb: [0, 0, 0], alpha: 0 };
  const parsed = parse(v);
  if (!parsed) throw new Error(`Cannot parse color "${value}"`);
  const c = toRgb(parsed);
  return {
    rgb: [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)],
    alpha: c.alpha ?? 1,
  };
}

/** Composites a translucent color over an opaque one, the way the browser does (sRGB). */
export function over(top: Rgba, under: Rgb): Rgb {
  const a = top.alpha;
  return [0, 1, 2].map((i) => Math.round(top.rgb[i] * a + under[i] * (1 - a))) as Rgb;
}

export type ContrastTier = "content" | "fine";

export interface PairScore {
  ratio: number;
  lc: number;
  passes: boolean;
}

export function scorePair(fg: Rgb, bg: Rgb, tier: ContrastTier): PairScore {
  // FLOOR to two decimals, never round: 4.4977 must read 4.49 and fail, as it does
  // in axe and in the WCAG definition ("at least 4.5"). Rounding turned a real
  // 4.4977 (white on dark primary-fill) into 4.50 and passed it, and axe then
  // flagged four buttons the gate had cleared.
  const ratio = Math.floor(wcagRatio(fg, bg) * 100) / 100;
  const lc = Math.round(apcaLc(fg, bg) * 10) / 10;
  const lcMin = tier === "fine" ? APCA_FINE_MIN : APCA_CONTENT_MIN;
  return { ratio, lc, passes: ratio >= WCAG_TEXT_MIN && Math.abs(lc) >= lcMin };
}
