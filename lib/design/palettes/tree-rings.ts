/**
 * Tree Rings: the colors of a cut trunk. Each year the tree lays down pale earlywood and then a
 * thin dark band of latewood, and a cross-section reads as those alternating bands around a
 * darker heart. The look is that section, in both modes.
 *
 * DARK is heartwood: a visibly brown ground (not near-black), a ladder of slightly lighter
 * umbers for raised and overlay surfaces, pale sapwood-cream type, and a honey-amber accent
 * (the lamplit color of old oak). The primary button is a honey fill with an umber label.
 *
 * LIGHT is sapwood: a tan ground deeper than paper, bark-brown ink, and the same honey
 * darkened until it reads as text on tan. The primary button inverts with the ground (bark
 * fill, cream label), as it does in Thinketh.
 *
 * Every foreground role is solved against the real surfaces (the lightness of each hue is
 * stepped until it clears the gate with margin), not eyeballed. Both modes define identical
 * keys (the gate refuses anything else) and pass the pair gate outright: there is no
 * known-failures list. Green stays the "success" color and red the "danger" color; honey is
 * the brand, so the three never share a hue.
 *
 * ARTWORK. The look also draws growth rings in the corner of each side panel and the note
 * canvas. They are a faint overlay, so they are held to a budget: the strongest stroke, laid
 * over any of the nine surfaces, must leave every text role above the floor. Measured with
 * the gate's own contrast code, honey at alpha 0.170 (light) and 0.172 (dark) is the most any
 * stroke may be; the look uses 0.11 and 0.07.
 */
import type { Palette } from "./types";

// The look's artwork: a trunk cross-section in the top-right corner of the file tree and the
// bottom-right corner of the note canvas, and one complete ring under the right panel's tab rail
// (app/palette-motifs.css owns the structure; the drawings are SVG files in
// public/images/palettes/, fetched only by a look that sets motif-art). Same switches in both
// modes; only the ink and the strength differ, below.
const MOTIF = {
  "motif-host": "relative",
  "motif-display": "block",
  "motif-art": "var(--art-growth-rings)",
  // The right panel's complete ring uses its own art (a whole slice with a hard bark edge, where
  // the corner art fades out) and its own, slightly stronger opacity, set per mode below.
  "motif-art-disc": "var(--art-growth-disc)",
};

// Decorative accents that are not part of the look: kept identical to Classic so the blocks
// that read them do not change meaning between palettes.
const NEON = {
  "neon-blue-primary": "#00D4FF",
  "neon-blue-secondary": "#FF6B35",
  "neon-blue-accent": "#7FFF00",
  "neon-blue-dark": "#0099CC",
  "neon-blue-light": "#33E0FF",
  "neon-gold-primary": "#FFD700",
  "neon-gold-secondary": "#00BFFF",
  "neon-gold-accent": "#FF1493",
  "neon-gold-dark": "#FFA500",
  "neon-gold-light": "#FFE44D",
  "neon-green-primary": "#00FF7F",
  "neon-green-secondary": "#FF8C00",
  "neon-green-accent": "#9370DB",
  "neon-green-dark": "#00CC66",
  "neon-green-light": "#33FF99",
};

export const treeRings: Palette = {
  id: "tree-rings",
  label: "Tree Rings",
  description: "Umber heartwood and tan sapwood, with a honey accent. One ring for every year.",
  family: "tree-rings",
  accent: { label: "Honey", light: "#884D01", dark: "#F5AE4B" },
  light: {
    ...NEON,
    "shale-dark": "#2A1D12",
    "shale-mid": "#5F4833",
    "shale-light": "#685441",
    "gold-primary": "#824900",
    "gold-dark": "#6B3900",
    "gold-light": "#804C00",
    "leaf-primary": "#3F612B",
    "leaf-light": "#3B612E",
    "leaf-bright": "#425F27",
    "on-gold": "#FBF6E9",
    "intent-primary": "#4A6C36",
    "intent-secondary": "#884D01",
    "intent-accent": "#67503B",
    "intent-danger": "#9B1F1B",
    "intent-neutral": "#907D6C",
    "text-primary": "#140B06",
    "text-secondary": "#2A1C10",
    "text-tertiary": "#67503B",
    "border-secondary": "rgba(42, 29, 18, 0.16)",
    "surface-input": "rgba(251, 246, 233, 0.7)",
    "surface-secondary": "rgba(42, 29, 18, 0.03)",
    "surface-glass-0-bg": "rgba(251, 246, 233, 0.6)",
    "surface-glass-0-border": "1px solid rgba(42, 29, 18, 0.08)",
    "surface-glass-0-shadow": "0 1px 2px 0 rgba(42, 29, 18, 0.05)",
    "surface-glass-1-bg": "rgba(251, 246, 233, 0.75)",
    "surface-glass-1-border": "1px solid rgba(42, 29, 18, 0.1)",
    "surface-glass-1-shadow": "0 4px 6px -1px rgba(42, 29, 18, 0.07)",
    "surface-glass-2-bg": "rgba(251, 246, 233, 0.88)",
    "surface-glass-2-border": "1px solid rgba(42, 29, 18, 0.12)",
    "surface-glass-2-shadow": "0 10px 15px -3px rgba(42, 29, 18, 0.1)",
    "scrollbar-thumb": "rgba(42, 29, 18, 0.22)",
    "scrollbar-thumb-hover": "rgba(42, 29, 18, 0.4)",
    "scrollbar-thumb-active": "rgba(42, 29, 18, 0.55)",
    "scrollbar-track": "transparent",
    "background": "#F2E8D2",
    "foreground": "#140B06",
    "card": "#FBF6E9",
    "card-foreground": "#140B06",
    "popover": "#FBF6E9",
    "popover-foreground": "#140B06",
    "primary": "#884D01",
    "primary-fill": "#33230F",
    "primary-foreground": "#F6EBD3",
    "secondary": "#E4D5B6",
    "secondary-foreground": "#2A1C10",
    "muted": "#E9DDC3",
    "muted-foreground": "#67503B",
    "accent": "#E1D0AE",
    "accent-foreground": "#140B06",
    "destructive": "#9B1F1B",
    "destructive-fill": "#B3321F",
    "destructive-foreground": "#FFFFFF",
    "border": "rgba(42, 29, 18, 0.16)",
    "input": "transparent",
    "input-background": "#E9DDC3",
    "ring": "#884D01",
    ...MOTIF,
    // Light: honey-dark pencil lines on tan. Budget 0.170; 0.11 keeps the strongest stroke at
    // 65% of it, a visible ΔE of about 0.05 against the ground.
    "motif-ink": "#884D01",
    "motif-opacity": "0.11",
    // The complete ring is one object rather than a faded corner, so it runs nearer the budget:
    // 0.13 is 76% of it.
    "motif-disc-opacity": "0.13",
  },
  dark: {
    ...NEON,
    "shale-dark": "#2E2217",
    "shale-mid": "#43321F",
    "shale-light": "#C0AE95",
    "gold-primary": "#F5AE4B",
    "gold-dark": "#F29A2D",
    "gold-light": "#F5CE87",
    "leaf-primary": "#9CC685",
    "leaf-light": "#A8D299",
    "leaf-bright": "#BCE5B3",
    "on-gold": "#1C140D",
    "intent-primary": "#9CC685",
    "intent-secondary": "#F5AE4B",
    "intent-accent": "#C0AE95",
    "intent-danger": "#FD8C7E",
    "intent-neutral": "#766453",
    "text-primary": "#F8EDD8",
    "text-secondary": "#EADCC5",
    "text-tertiary": "#C0AE95",
    "border-secondary": "rgba(235, 221, 191, 0.16)",
    "surface-input": "rgba(235, 221, 191, 0.05)",
    "surface-secondary": "rgba(235, 221, 191, 0.04)",
    "surface-glass-0-bg": "rgba(235, 221, 191, 0.04)",
    "surface-glass-0-border": "1px solid rgba(235, 221, 191, 0.1)",
    "surface-glass-0-shadow": "0 1px 2px 0 rgba(0, 0, 0, 0.5)",
    "surface-glass-1-bg": "rgba(235, 221, 191, 0.06)",
    "surface-glass-1-border": "1px solid rgba(235, 221, 191, 0.13)",
    "surface-glass-1-shadow": "0 4px 6px -1px rgba(0, 0, 0, 0.6)",
    "surface-glass-2-bg": "rgba(235, 221, 191, 0.09)",
    "surface-glass-2-border": "1px solid rgba(235, 221, 191, 0.17)",
    "surface-glass-2-shadow": "0 24px 48px 0 rgba(0, 0, 0, 0.6)",
    "scrollbar-thumb": "rgba(235, 221, 191, 0.18)",
    "scrollbar-thumb-hover": "rgba(235, 221, 191, 0.34)",
    "scrollbar-thumb-active": "rgba(235, 221, 191, 0.5)",
    "scrollbar-track": "transparent",
    "background": "#1C140D",
    "foreground": "#EADCC5",
    "card": "#251B12",
    "card-foreground": "#EADCC5",
    "popover": "#2C2016",
    "popover-foreground": "#EADCC5",
    "primary": "#F5AE4B",
    "primary-fill": "#F5AE4B",
    "primary-foreground": "#1C140D",
    "secondary": "#33261A",
    "secondary-foreground": "#EADCC5",
    "muted": "#2A1F15",
    "muted-foreground": "#C0AE95",
    "accent": "#30241A",
    "accent-foreground": "#F8EDD8",
    "destructive": "#FD8C7E",
    "destructive-fill": "#C9402F",
    "destructive-foreground": "#FFFFFF",
    "border": "rgba(235, 221, 191, 0.14)",
    "input": "transparent",
    "input-background": "#251B12",
    "ring": "#F5AE4B",
    ...MOTIF,
    // Dark: lamplit honey lines on umber. Budget 0.172; 0.07 keeps the strongest stroke at 41%
    // of it, the same visible ΔE of about 0.05 (dark grounds need less alpha for the same read).
    "motif-ink": "#F5AE4B",
    "motif-opacity": "0.07",
    // 0.10 is 58% of the 0.172 budget.
    "motif-disc-opacity": "0.10",
  },
  surfaces: {
    light: {
      base: { bg: "#F2E8D2", ink: "#2A1C10", muted: "#67503B", accent: "#864B00", brand: "#824700", danger: "#9B1F1B", heading: "#140B06", hairline: "rgba(42, 29, 18, 0.12)", edge: "#907D6C" },
      raised: { bg: "#FBF6E9", ink: "#2A1C10", muted: "#67503B", accent: "#884D01", brand: "#824700", danger: "#9B1F1B", heading: "#140B06", hairline: "rgba(42, 29, 18, 0.12)", edge: "#998674" },
      sunken: { bg: "#E9DDC3", ink: "#2A1C10", muted: "#644E38", accent: "#7D4600", brand: "#7E4400", danger: "#9B1F1B", heading: "#140B06", hairline: "rgba(42, 29, 18, 0.14)", edge: "#897665" },
      chrome: { bg: "#EDE2C9", ink: "#2A1C10", muted: "#67503B", accent: "#804800", brand: "#824700", danger: "#9B1F1B", heading: "#140B06", hairline: "rgba(42, 29, 18, 0.13)", edge: "#8C7967" },
      overlay: { bg: "#FBF6E9", ink: "#2A1C10", muted: "#67503B", accent: "#884D01", brand: "#824700", danger: "#9B1F1B", heading: "#140B06", hairline: "rgba(42, 29, 18, 0.12)", edge: "#998674" },
      selected: { bg: "#E1D0AE", ink: "#2A1C10", muted: "#5D4631", accent: "#733F00", brand: "#743E00", danger: "#951815", heading: "#140B06", hairline: "rgba(42, 29, 18, 0.16)", edge: "#816E5D" },
      accent: { bg: "#2A1D12", ink: "#EADCC5", muted: "#C0AE95", accent: "#F5AE4B", brand: "#F5AE4B", danger: "#FD8C7E", heading: "#F8EDD8", hairline: "rgba(235, 221, 191, 0.2)", edge: "#7D6B5A" },
      warning: { bg: "#F8E6B5", ink: "#362600", muted: "#5F4A1A", accent: "#854A00", brand: "#824700", danger: "#9B1F1B", heading: "#241900", hairline: "rgba(58, 42, 0, 0.18)", edge: "#8F7C6B" },
      brand: { bg: "#F6E2BD", ink: "#2A1C10", muted: "#67503B", accent: "#824800", brand: "#824700", danger: "#9B1F1B", heading: "#140B06", hairline: "rgba(42, 29, 18, 0.14)", edge: "#8D7A68" },
    },
    dark: {
      base: { bg: "#1C140D", ink: "#EADCC5", muted: "#C0AE95", accent: "#F5AE4B", brand: "#F5AE4B", danger: "#FD8C7E", heading: "#F8EDD8", hairline: "rgba(235, 221, 191, 0.1)", edge: "#766453" },
      raised: { bg: "#251B12", ink: "#EADCC5", muted: "#C0AE95", accent: "#F5AE4B", brand: "#F5AE4B", danger: "#FD8C7E", heading: "#F8EDD8", hairline: "rgba(235, 221, 191, 0.1)", edge: "#7C6958" },
      sunken: { bg: "#140E08", ink: "#EADCC5", muted: "#C0AE95", accent: "#F5AE4B", brand: "#F5AE4B", danger: "#FD8C7E", heading: "#F8EDD8", hairline: "rgba(235, 221, 191, 0.1)", edge: "#736150" },
      chrome: { bg: "#20170F", ink: "#EADCC5", muted: "#C0AE95", accent: "#F5AE4B", brand: "#F5AE4B", danger: "#FD8C7E", heading: "#F8EDD8", hairline: "rgba(235, 221, 191, 0.1)", edge: "#786655" },
      overlay: { bg: "#2C2016", ink: "#EADCC5", muted: "#C0AE95", accent: "#F5AE4B", brand: "#F5AE4B", danger: "#FF8D7F", heading: "#F8EDD8", hairline: "rgba(235, 221, 191, 0.12)", edge: "#7F6D5B" },
      selected: { bg: "#382A1B", ink: "#EADCC5", muted: "#C2B097", accent: "#F5AE4B", brand: "#F5AE4B", danger: "#FF9588", heading: "#F8EDD8", hairline: "rgba(235, 221, 191, 0.14)", edge: "#8A7765" },
      accent: { bg: "#EBDDBF", ink: "#2A1C10", muted: "#67503B", accent: "#884D01", brand: "#824700", danger: "#9B1F1B", heading: "#140B06", hairline: "rgba(28, 20, 13, 0.2)", edge: "#897665" },
      warning: { bg: "#2D2409", ink: "#F1DCA9", muted: "#CCB484", accent: "#F5AE4B", brand: "#F5AE4B", danger: "#FF8E81", heading: "#FFF1CC", hairline: "rgba(240, 220, 160, 0.16)", edge: "#826F5E" },
      brand: { bg: "#35220E", ink: "#EADCC5", muted: "#C0AE95", accent: "#F5AE4B", brand: "#F5AE4B", danger: "#FF9082", heading: "#F8EDD8", hairline: "rgba(240, 170, 70, 0.18)", edge: "#83705F" },
    },
  },
  // Dark Tree Rings is brown, so a hover veil goes toward sapwood cream (lighter); on tan it goes toward bark.
  washes: {
    light: ["rgba(42, 29, 18, 0.04)", "rgba(42, 29, 18, 0.08)"],
    dark: ["rgba(235, 221, 191, 0.05)", "rgba(235, 221, 191, 0.09)"],
  },
  knownFailures: [],
};
