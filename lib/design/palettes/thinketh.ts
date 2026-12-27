/**
 * Thinketh: the warm near-black look of the Thinketh site, with a derived paper-and-ink light mode.
 *
 * DARK is the site's own look (design_handoff_thinketh_site): a near-black ground (#0A0908),
 * a ladder of slightly lighter warm blacks for raised/overlay surfaces, cream type (#F5EFDC
 * headings, #E9E3D2 body), a coral accent (#E0A08F) and a signature red (#C9402F) that is
 * used for fills, edges and selection, never for text (it reads 4.0:1 and scores only Lc 28 on the ground).
 * The handoff's body gray (#9A927F) fails the APCA floor on that ground, so muted text is
 * lifted to #ADA591.
 *
 * LIGHT is derived, not designed by the site: the cream becomes the page, the near-black
 * becomes the ink, and the coral and red are darkened until they clear the floor as text on
 * paper. The primary button inverts with the ground (cream on black in dark, black on cream
 * in light), as it does on the site.
 *
 * Both modes define identical keys (the gate refuses anything else) and pass the pair gate
 * outright: there is no known-failures list.
 */
import type { Palette } from "./types";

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

// The brand ramps keep Classic's variable names (components read `gold-*` as "the brand
// color"): here gold is the coral ramp, shale the warm-neutral ramp, leaf the green.
// Older code reads these as TEXT (about 350 call sites) as well as fills and borders, so every
// value is chosen to be readable as text on that mode's page: bright on the dark ground,
// dark on paper. Classic's ramps are not, which is part of why its old screens fail today.
const RAMPS_LIGHT = {
  "shale-dark": "#1A1712",
  "shale-mid": "#4A4436",
  "shale-light": "#686152",
  "gold-primary": "#92402B",
  "gold-dark": "#7E3222",
  "gold-light": "#A3442B",
  "leaf-primary": "#3F6A3B",
  "leaf-light": "#416B3D",
  "leaf-bright": "#3A6336",
  // The label on a gold-ramp fill (a button, a badge). The ramp is dark on paper, so cream.
  "on-gold": "#FAF6E8",
};
const RAMPS_DARK = {
  "shale-dark": "#2A271F",
  "shale-mid": "#3D3529",
  "shale-light": "#ADA591",
  "gold-primary": "#E0A08F",
  "gold-dark": "#E8826E",
  "gold-light": "#EDB9AA",
  "leaf-primary": "#86AB81",
  "leaf-light": "#9FBF9A",
  "leaf-bright": "#B7D4B2",
  // The ramp is bright on the dark ground, so the label on a gold fill is the ground's near-black.
  "on-gold": "#0A0908",
};

/**
 * The base every Thinketh accent is a small change from, and itself the "Ember" accent. The
 * default Thinketh is Brass (thinketh-accents.ts): coral sits close to the danger red.
 */
export const thinkethEmber: Palette = {
  id: "thinketh-ember",
  label: "Thinketh Ember",
  description: "The site's own coral. Warm, and the closest of the accents to a danger red.",
  family: "thinketh",
  accent: { label: "Ember", light: "#A4472F", dark: "#E0A08F" },
  light: {
    ...NEON,
    ...RAMPS_LIGHT,
    "intent-primary": "#4F7A4B",
    "intent-secondary": "#A4472F",
    "intent-accent": "#6B6455",
    "intent-danger": "#A32A1B",
    "intent-neutral": "#857D69",
    "text-primary": "#1A1712",
    "text-secondary": "#3A352A",
    "text-tertiary": "#5E5747",
    "border-secondary": "rgba(26, 23, 18, 0.16)",
    "surface-input": "rgba(255, 254, 250, 0.7)",
    "surface-secondary": "rgba(26, 23, 18, 0.03)",
    "surface-glass-0-bg": "rgba(255, 254, 250, 0.6)",
    "surface-glass-0-border": "1px solid rgba(26, 23, 18, 0.08)",
    "surface-glass-0-shadow": "0 1px 2px 0 rgba(26, 23, 18, 0.05)",
    "surface-glass-1-bg": "rgba(255, 254, 250, 0.75)",
    "surface-glass-1-border": "1px solid rgba(26, 23, 18, 0.1)",
    "surface-glass-1-shadow": "0 4px 6px -1px rgba(26, 23, 18, 0.07)",
    "surface-glass-2-bg": "rgba(255, 254, 250, 0.88)",
    "surface-glass-2-border": "1px solid rgba(26, 23, 18, 0.12)",
    "surface-glass-2-shadow": "0 10px 15px -3px rgba(26, 23, 18, 0.1)",
    "scrollbar-thumb": "rgba(26, 23, 18, 0.22)",
    "scrollbar-thumb-hover": "rgba(26, 23, 18, 0.4)",
    "scrollbar-thumb-active": "rgba(26, 23, 18, 0.55)",
    "scrollbar-track": "transparent",
    "background": "#FAF6E8",
    "foreground": "#1A1712",
    "card": "#FFFEFA",
    "card-foreground": "#1A1712",
    "popover": "#FFFEFA",
    "popover-foreground": "#1A1712",
    "primary": "#8E3A28",
    "primary-fill": "#1A1712",
    "primary-foreground": "#F5EFDC",
    "secondary": "#E8DFC6",
    "secondary-foreground": "#1A1712",
    "muted": "#F0E9D5",
    "muted-foreground": "#5E5747",
    "accent": "#E8DFC6",
    "accent-foreground": "#1A1712",
    "destructive": "#A32A1B",
    "destructive-fill": "#B3321F",
    "destructive-foreground": "#FFFFFF",
    "border": "rgba(26, 23, 18, 0.16)",
    "input": "transparent",
    "input-background": "#F0E9D5",
    "ring": "#A4472F",
  },
  dark: {
    ...NEON,
    ...RAMPS_DARK,
    "intent-primary": "#7FA37A",
    "intent-secondary": "#E0A08F",
    "intent-accent": "#8A8270",
    "intent-danger": "#F08A78",
    "intent-neutral": "#6F6857",
    "text-primary": "#F5EFDC",
    "text-secondary": "#E9E3D2",
    "text-tertiary": "#ADA591",
    "border-secondary": "rgba(245, 239, 220, 0.16)",
    "surface-input": "rgba(245, 239, 220, 0.05)",
    "surface-secondary": "rgba(245, 239, 220, 0.04)",
    "surface-glass-0-bg": "rgba(245, 239, 220, 0.04)",
    "surface-glass-0-border": "1px solid rgba(245, 239, 220, 0.1)",
    "surface-glass-0-shadow": "0 1px 2px 0 rgba(0, 0, 0, 0.5)",
    "surface-glass-1-bg": "rgba(245, 239, 220, 0.06)",
    "surface-glass-1-border": "1px solid rgba(245, 239, 220, 0.13)",
    "surface-glass-1-shadow": "0 4px 6px -1px rgba(0, 0, 0, 0.6)",
    "surface-glass-2-bg": "rgba(245, 239, 220, 0.09)",
    "surface-glass-2-border": "1px solid rgba(245, 239, 220, 0.17)",
    "surface-glass-2-shadow": "0 24px 48px 0 rgba(0, 0, 0, 0.6)",
    "scrollbar-thumb": "rgba(245, 239, 220, 0.18)",
    "scrollbar-thumb-hover": "rgba(245, 239, 220, 0.34)",
    "scrollbar-thumb-active": "rgba(245, 239, 220, 0.5)",
    "scrollbar-track": "transparent",
    "background": "#0A0908",
    "foreground": "#E9E3D2",
    "card": "#12100C",
    "card-foreground": "#E9E3D2",
    "popover": "#16130E",
    "popover-foreground": "#E9E3D2",
    "primary": "#E0A08F",
    "primary-fill": "#F5EFDC",
    "primary-foreground": "#0A0908",
    "secondary": "#241F19",
    "secondary-foreground": "#E9E3D2",
    "muted": "#1A1712",
    "muted-foreground": "#ADA591",
    "accent": "#1F1B14",
    "accent-foreground": "#F5EFDC",
    "destructive": "#F08A78",
    "destructive-fill": "#C9402F",
    "destructive-foreground": "#FFFFFF",
    "border": "rgba(245, 239, 220, 0.14)",
    "input": "transparent",
    "input-background": "#12100C",
    "ring": "#E0A08F",
  },
  surfaces: {
    light: {
      base: { bg: "#FAF6E8", ink: "#1A1712", muted: "#5E5747", accent: "#A4472F", brand: "#8E3A28", danger: "#A32A1B", heading: "#0A0908", hairline: "rgba(26, 23, 18, 0.12)", edge: "#857D69" },
      raised: { bg: "#FFFEFA", ink: "#1A1712", muted: "#5E5747", accent: "#A4472F", brand: "#8E3A28", danger: "#A32A1B", heading: "#0A0908", hairline: "rgba(26, 23, 18, 0.12)", edge: "#857D69" },
      sunken: { bg: "#F0E9D5", ink: "#1A1712", muted: "#564F40", accent: "#9C4029", brand: "#843626", danger: "#98271A", heading: "#0A0908", hairline: "rgba(26, 23, 18, 0.14)", edge: "#7B7360" },
      chrome: { bg: "#F3EDDC", ink: "#1A1712", muted: "#585142", accent: "#9F422B", brand: "#883826", danger: "#9C291B", heading: "#0A0908", hairline: "rgba(26, 23, 18, 0.13)", edge: "#7F7764" },
      overlay: { bg: "#FFFEFA", ink: "#1A1712", muted: "#5E5747", accent: "#A4472F", brand: "#8E3A28", danger: "#A32A1B", heading: "#0A0908", hairline: "rgba(26, 23, 18, 0.12)", edge: "#857D69" },
      selected: { bg: "#E8DFC6", ink: "#1A1712", muted: "#4F493B", accent: "#923B25", brand: "#7E3222", danger: "#8F2417", heading: "#0A0908", hairline: "rgba(26, 23, 18, 0.16)", edge: "#716956" },
      accent: { bg: "#1A1712", ink: "#F5EFDC", muted: "#CFC7B2", accent: "#F0B3A3", brand: "#F0B3A3", danger: "#FFAA98", heading: "#FAF6E8", hairline: "rgba(245, 239, 220, 0.2)", edge: "#8A8270" },
      warning: { bg: "#FBEBC0", ink: "#3A2A00", muted: "#6B4F00", accent: "#7A4B00", brand: "#7A4B00", danger: "#A32A1B", heading: "#2E2000", hairline: "rgba(58, 42, 0, 0.18)", edge: "#8A7340" },
      brand: { bg: "#F7E6DE", ink: "#1A1712", muted: "#5E5040", accent: "#9C3F2A", brand: "#8A3524", danger: "#9B281B", heading: "#0A0908", hairline: "rgba(26, 23, 18, 0.14)", edge: "#8F6F62" },
    },
    dark: {
      base: { bg: "#0A0908", ink: "#E9E3D2", muted: "#ADA591", accent: "#E0A08F", brand: "#E0A08F", danger: "#F08A78", heading: "#F5EFDC", hairline: "rgba(245, 239, 220, 0.1)", edge: "#6F6857" },
      raised: { bg: "#12100C", ink: "#E9E3D2", muted: "#ADA591", accent: "#E0A08F", brand: "#E0A08F", danger: "#F08A78", heading: "#F5EFDC", hairline: "rgba(245, 239, 220, 0.1)", edge: "#6F6857" },
      sunken: { bg: "#060504", ink: "#E9E3D2", muted: "#ADA591", accent: "#E0A08F", brand: "#E0A08F", danger: "#F08A78", heading: "#F5EFDC", hairline: "rgba(245, 239, 220, 0.1)", edge: "#6F6857" },
      chrome: { bg: "#0E0C09", ink: "#E9E3D2", muted: "#ADA591", accent: "#E0A08F", brand: "#E0A08F", danger: "#F08A78", heading: "#F5EFDC", hairline: "rgba(245, 239, 220, 0.1)", edge: "#6F6857" },
      overlay: { bg: "#16130E", ink: "#E9E3D2", muted: "#ADA591", accent: "#E0A08F", brand: "#E0A08F", danger: "#F08A78", heading: "#F5EFDC", hairline: "rgba(245, 239, 220, 0.12)", edge: "#7A7260" },
      selected: { bg: "#1F1B14", ink: "#F5EFDC", muted: "#B3AB96", accent: "#EDB2A3", brand: "#EDB2A3", danger: "#F59A8A", heading: "#FAF6E8", hairline: "rgba(245, 239, 220, 0.14)", edge: "#7A7260" },
      accent: { bg: "#F5EFDC", ink: "#0A0908", muted: "#3A352A", accent: "#8E3A28", brand: "#8E3A28", danger: "#A32A1B", heading: "#0A0908", hairline: "rgba(10, 9, 8, 0.2)", edge: "#6F6857" },
      warning: { bg: "#2A1F10", ink: "#F2DDB0", muted: "#D9C08A", accent: "#F4C873", brand: "#F4C873", danger: "#FFAA98", heading: "#FFF1D0", hairline: "rgba(242, 221, 176, 0.16)", edge: "#8A7248" },
      brand: { bg: "#261812", ink: "#E9E3D2", muted: "#B8A89E", accent: "#F0B3A3", brand: "#F0B3A3", danger: "#FFA494", heading: "#F5EFDC", hairline: "rgba(240, 179, 163, 0.18)", edge: "#94604F" },
    },
  },
  // Dark Thinketh is near-black, so a hover veil goes toward cream (lighter); on paper it goes toward ink.
  washes: {
    light: ["rgba(26, 23, 18, 0.04)", "rgba(26, 23, 18, 0.08)"],
    dark: ["rgba(245, 239, 220, 0.05)", "rgba(245, 239, 220, 0.09)"],
  },
  knownFailures: [],
};
