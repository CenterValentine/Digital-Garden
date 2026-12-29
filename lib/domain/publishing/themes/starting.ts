/** The four starting themes. None can be edited; a change starts from a copy. */
import type { PublishedTheme, ThemeColors, ThemeId } from "./types";

/** "black 8%", as Tailwind's `black/8` renders it. */
const veil = (color: string, percent: number) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;

/** Every role a theme needs, from the handful a designer actually chooses. */
function fromRoles(r: {
  bg: string;
  ink: string;
  muted: string;
  heading: string;
  link: string;
  linkHover: string;
  hairline: string;
  raised: string;
  sunken: string;
}): ThemeColors {
  return {
    bg: r.bg,
    ink: r.ink,
    title: r.heading,
    heading: r.heading,
    body: r.ink,
    soft: r.ink,
    muted: r.muted,
    subtle: r.muted,
    faint: r.muted,
    card: r.raised,
    cardHover: r.sunken,
    well: r.sunken,
    chip: r.sunken,
    line: r.hairline,
    lineMid: r.hairline,
    lineStrong: r.link,
    link: r.link,
    linkHover: r.linkHover,
    quoteLine: r.link,
    quoteInk: r.muted,
    codeBg: r.sunken,
    codeInk: r.ink,
    preBg: r.sunken,
    preLine: r.hairline,
    rule: r.hairline,
    tableLine: r.hairline,
    thBg: r.sunken,
    thInk: r.heading,
  };
}

const NEWSREADER = 'var(--font-newsreader), Georgia, "Times New Roman", serif';

const TODAY: PublishedTheme = {
  id: "today",
  name: "Today",
  description: "How published pages have always looked.",
  band: "none",
  directory: "cards",
  // Must equal the defaults in app/published-theme.css (published-themes:check).
  light: {
    bg: "#ffffff",
    ink: "var(--color-gray-900)",
    title: "var(--color-gray-900)",
    heading: "#111827",
    body: "rgba(0, 0, 0, 0.82)",
    soft: veil("#000", 70),
    muted: veil("#000", 60),
    subtle: veil("#000", 55),
    faint: veil("#000", 45),
    card: veil("#000", 3),
    cardHover: veil("#000", 5),
    well: veil("#000", 5),
    chip: veil("#000", 8),
    line: veil("#000", 8),
    lineMid: veil("#000", 10),
    lineStrong: veil("#000", 15),
    link: "#2563eb",
    linkHover: "#1d4ed8",
    quoteLine: "rgba(0, 0, 0, 0.15)",
    quoteInk: "rgba(0, 0, 0, 0.65)",
    codeBg: "rgba(0, 0, 0, 0.06)",
    codeInk: "rgba(0, 0, 0, 0.85)",
    preBg: "rgba(0, 0, 0, 0.04)",
    preLine: "rgba(0, 0, 0, 0.08)",
    rule: "rgba(0, 0, 0, 0.1)",
    tableLine: "rgba(0, 0, 0, 0.12)",
    thBg: "rgba(0, 0, 0, 0.04)",
    thInk: "#111827",
  },
  dark: {
    bg: "#0a0a0a",
    ink: "#ffffff",
    title: "#ffffff",
    heading: "#ffffff",
    body: "rgba(255, 255, 255, 0.82)",
    soft: veil("#fff", 60),
    muted: veil("#fff", 50),
    subtle: veil("#fff", 50),
    faint: veil("#fff", 30),
    card: veil("#fff", 3),
    cardHover: veil("#fff", 5),
    well: veil("#fff", 5),
    chip: veil("#fff", 8),
    line: veil("#fff", 8),
    lineMid: veil("#fff", 10),
    lineStrong: veil("#fff", 15),
    link: "rgba(147, 197, 253, 0.9)",
    linkHover: "rgba(147, 197, 253, 1)",
    quoteLine: "rgba(255, 255, 255, 0.15)",
    quoteInk: "rgba(255, 255, 255, 0.55)",
    codeBg: "rgba(255, 255, 255, 0.06)",
    codeInk: "rgba(255, 255, 255, 0.9)",
    preBg: "rgba(255, 255, 255, 0.05)",
    preLine: "rgba(255, 255, 255, 0.08)",
    rule: "rgba(255, 255, 255, 0.1)",
    tableLine: "rgba(255, 255, 255, 0.1)",
    thBg: "rgba(255, 255, 255, 0.04)",
    thInk: "#ffffff",
  },
};

// Classic and Thinketh take their colors from the app looks of the same name
// (lib/design/palettes), so a site can match the app it was written in.
const CLASSIC: PublishedTheme = {
  id: "classic",
  name: "Classic",
  description: "The garden's slate, green and gold.",
  band: "line",
  directory: "list",
  light: fromRoles({
    bg: "#ffffff", ink: "#171717", muted: "#5b6472", heading: "#2d4256",
    link: "#297838", linkHover: "#1f5c2b", hairline: "rgba(70, 94, 115, 0.2)",
    raised: "#f7f7f9", sunken: "#ececf0",
  }),
  dark: fromRoles({
    bg: "#465e73", ink: "#f1e5c6", muted: "#e1d2af", heading: "#fbf2da",
    link: "#9de5a8", linkHover: "#c2f0ca", hairline: "rgba(229, 212, 176, 0.28)",
    raised: "#2d4a4b", sunken: "#34495b",
  }),
};

const THINKETH: PublishedTheme = {
  id: "thinketh",
  name: "Thinketh",
  description: "Near-black and cream with a brass accent.",
  fonts: { heading: NEWSREADER },
  band: "line",
  directory: "cards",
  light: fromRoles({
    bg: "#faf6e8", ink: "#1a1712", muted: "#5e5747", heading: "#0a0908",
    link: "#6a5100", linkHover: "#493700", hairline: "rgba(26, 23, 18, 0.14)",
    raised: "#fffefa", sunken: "#f0e9d5",
  }),
  dark: fromRoles({
    bg: "#0a0908", ink: "#e9e3d2", muted: "#ada591", heading: "#f5efdc",
    link: "#d7b45b", linkHover: "#ddc997", hairline: "rgba(245, 239, 220, 0.12)",
    raised: "#12100c", sunken: "#191610",
  }),
};

const GROWTH_RINGS: PublishedTheme = {
  id: "growth-rings",
  name: "Growth Rings",
  description: "Parchment and forest, serif type and slow rings.",
  fonts: { body: NEWSREADER, heading: NEWSREADER },
  band: "masthead",
  directory: "magazine",
  light: fromRoles({
    bg: "#f3eedf", ink: "#2a2418", muted: "#5c523c", heading: "#1e2a1a",
    link: "#7a4e1e", linkHover: "#54340f", hairline: "rgba(42, 36, 24, 0.18)",
    raised: "#fbf8ee", sunken: "#eae3cf",
  }),
  dark: fromRoles({
    bg: "#10140f", ink: "#e6e0cc", muted: "#aca48c", heading: "#f3ebd3",
    link: "#d9b36c", linkHover: "#ead0a0", hairline: "rgba(230, 224, 204, 0.16)",
    raised: "#171d16", sunken: "#1c231a",
  }),
};

export const STARTING_THEMES: Record<ThemeId, PublishedTheme> = {
  today: TODAY,
  classic: CLASSIC,
  thinketh: THINKETH,
  "growth-rings": GROWTH_RINGS,
};
