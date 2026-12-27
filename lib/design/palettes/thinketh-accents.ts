/**
 * Thinketh accent variants: the same near-black and cream look as `thinketh-ember` (the coral
 * base), with the accent swapped for another hue. Coral reads close to the danger red (Delete,
 * errors), so Brass is the default Thinketh (id `thinketh`) and the rest, Ember included, are
 * offered as accent choices in Settings → Appearance.
 *
 * An accent never fills a button (the primary button stays cream on black / black on cream)
 * and never touches the danger or warning colors. It is only text, icons, rings, edges and
 * one tinted "brand" surface, so each variant replaces exactly those values on top of the
 * base palette and inherits everything else. Every variant is a full palette, so the pair
 * gate (scripts/validate-palettes.ts) checks it like any other: nothing here is exempt.
 *
 * The values were solved, not eyeballed: for each role, the lightest (on dark) or darkest
 * (on paper) lightness in the hue that keeps the same margin the coral has, measured against
 * the real surfaces it sits on. To add an accent, solve the same roles for a new hue.
 */
import { thinkethEmber } from "./thinketh";
import type { Palette, Surface, SurfaceSpec } from "./types";

interface AccentSpec {
  id: string;
  label: string;
  /** The name in the accent row. */
  accent: string;
  description: string;
  light: {
    /** Accent text on the page, raised and overlay surfaces. */
    onPaper: string;
    /** The same on the darker paper surfaces (sunken, chrome, selected). */
    onPaperDeep: string;
    /** The deeper "brand" text and the `primary` token. */
    brandText: string;
    /** Accent text on the near-black fill surface. */
    onInk: string;
    brandBg: string;
    brandBgText: string;
    brandEdge: string;
    ramp: { primary: string; dark: string; light: string };
  };
  dark: {
    /** Accent text on the near-black surfaces; also `primary`, `ring`. */
    onBlack: string;
    /** The same on the selected row. */
    onSelected: string;
    /** Accent text on the cream fill surface. */
    onCream: string;
    brandBg: string;
    brandBgText: string;
    brandEdge: string;
    ramp: { primary: string; dark: string; light: string };
  };
}

function rgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function withAccent(a: AccentSpec): Palette {
  const p: Palette = structuredClone(thinkethEmber);
  p.id = a.id;
  p.label = a.label;
  p.description = a.description;
  p.family = "thinketh";
  p.extends = thinkethEmber.id;
  p.accent = { label: a.accent, light: a.light.onPaper, dark: a.dark.onBlack };

  const set = (s: Record<Surface, SurfaceSpec>, names: Surface[], patch: Partial<SurfaceSpec>) => {
    for (const n of names) Object.assign(s[n], patch);
  };

  // LIGHT
  const l = a.light;
  Object.assign(p.light, {
    "intent-secondary": l.onPaperDeep,
    primary: l.brandText,
    ring: l.onPaper,
    "gold-primary": l.ramp.primary,
    "gold-dark": l.ramp.dark,
    "gold-light": l.ramp.light,
  });
  set(p.surfaces.light, ["base", "raised", "overlay"], { accent: l.onPaper, brand: l.brandText });
  set(p.surfaces.light, ["sunken", "chrome", "selected"], { accent: l.onPaperDeep, brand: l.brandText });
  set(p.surfaces.light, ["accent"], { accent: l.onInk, brand: l.onInk });
  set(p.surfaces.light, ["brand"], { bg: l.brandBg, accent: l.brandBgText, brand: l.brandBgText, edge: l.brandEdge });

  // DARK
  const d = a.dark;
  Object.assign(p.dark, {
    "intent-secondary": d.onBlack,
    primary: d.onBlack,
    ring: d.onBlack,
    "gold-primary": d.ramp.primary,
    "gold-dark": d.ramp.dark,
    "gold-light": d.ramp.light,
  });
  set(p.surfaces.dark, ["base", "raised", "sunken", "chrome", "overlay"], { accent: d.onBlack, brand: d.onBlack });
  set(p.surfaces.dark, ["selected"], { accent: d.onSelected, brand: d.onSelected });
  set(p.surfaces.dark, ["accent"], { accent: d.onCream, brand: d.onCream });
  set(p.surfaces.dark, ["brand"], {
    bg: d.brandBg, accent: d.brandBgText, brand: d.brandBgText, edge: d.brandEdge, hairline: rgba(d.brandBgText, 0.18),
  });
  return p;
}

export const thinkethBrass: Palette = withAccent({
  id: "thinketh",
  label: "Thinketh Brass",
  accent: "Brass",
  description: "Warm antique gold. Sits with the cream and the existing gold folders.",
    light: {
      onPaper: "#7A5E05", onPaperDeep: "#6A5100", brandText: "#594400", onInk: "#CCB47A",
      brandBg: "#F0E9D7", brandBgText: "#6A5100", brandEdge: "#887C5F",
      ramp: { primary: "#6A5100", dark: "#493700", light: "#785C00" },
    },
    dark: {
      onBlack: "#D5B259", onSelected: "#DAB75E", onCream: "#6A5100",
      brandBg: "#1E1604", brandBgText: "#CFB470", brandEdge: "#7B6C46",
      ramp: { primary: "#D7B45B", dark: "#D1A83A", light: "#DDC997" },
    },
});

export const thinkethSage: Palette = withAccent({
  id: "thinketh-sage",
  label: "Thinketh Sage",
  accent: "Sage",
  description: "Muted garden green, from the leaf ramp.",
    light: {
      onPaper: "#466B47", onPaperDeep: "#395D3A", brandText: "#2D4E2E", onInk: "#A1BEA1",
      brandBg: "#E3EDE2", brandBgText: "#3B5D3C", brandEdge: "#718271",
      ramp: { primary: "#395D3A", dark: "#1E4120", light: "#446945" },
    },
    dark: {
      onBlack: "#96C196", onSelected: "#9BC69B", onCream: "#3A5D3B",
      brandBg: "#0E1B0E", brandBgText: "#9EC09E", brandEdge: "#607360",
      ramp: { primary: "#98C398", dark: "#89BA89", light: "#B8D2B8" },
    },
});

export const thinkethMist: Palette = withAccent({
  id: "thinketh-mist",
  label: "Thinketh Mist",
  accent: "Mist",
  description: "Cool steel blue. Calm, and clearly not a status color.",
    light: {
      onPaper: "#416680", onPaperDeep: "#335972", brandText: "#274A62", onInk: "#9DBBD1",
      brandBg: "#E1EBF3", brandBgText: "#355871", brandEdge: "#6F7F8B",
      ramp: { primary: "#335972", dark: "#173D55", light: "#3E647E" },
    },
    dark: {
      onBlack: "#8FBBDB", onSelected: "#94C0E0", onCream: "#345871",
      brandBg: "#0C1922", brandBgText: "#98BBD4", brandEdge: "#5C707E",
      ramp: { primary: "#92BEDD", dark: "#81B4D8", light: "#B4CEE1" },
    },
});

export const thinkethSilver: Palette = withAccent({
  id: "thinketh-silver",
  label: "Thinketh Silver",
  accent: "Silver",
  description: "The tree's own silver. Almost no hue, so it can never read as a state.",
    light: {
      onPaper: "#5E6369", onPaperDeep: "#50555B", brandText: "#42474D", onInk: "#B2B7BB",
      brandBg: "#E8EAEB", brandBgText: "#50555B", brandEdge: "#7B7D80",
      ramp: { primary: "#50555B", dark: "#353A40", light: "#5B6167" },
    },
    dark: {
      onBlack: "#C6CDD4", onSelected: "#D2D9E0", onCream: "#50555B",
      brandBg: "#161719", brandBgText: "#B2B7BC", brandEdge: "#6B6E71",
      ramp: { primary: "#D3DAE1", dark: "#A8AFB7", light: "#C7CBCF" },
    },
});
