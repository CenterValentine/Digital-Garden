/** The three starting themes. None can be edited; a change starts from a copy. */
import type { PublishedTheme, ThemeColors, ThemeId } from "./types";


/** Every role a theme needs, from the handful a designer actually chooses. */
function fromRoles(r: {
  bg: string;
  ink: string;
  /** Introductions and other second-voice text. */
  soft: string;
  /** Dates, counts and labels. */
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
    soft: r.soft,
    muted: r.soft,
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

const CLASSIC: PublishedTheme = {
  id: "classic",
  name: "Classic",
  description: "One plain column and thin lines.",
  light: fromRoles({
    bg: "#ffffff", ink: "#1c2430", soft: "#4d5767", muted: "#626c7b", heading: "#1c2430",
    link: "#2b5c8a", linkHover: "#1e4668", hairline: "#e4e7ec",
    raised: "#f6f7f9", sunken: "#eef0f3",
  }),
  dark: fromRoles({
    bg: "#111316", ink: "#e9ebef", soft: "#b9c0ca", muted: "#8b939f", heading: "#f3f4f6",
    link: "#93bde6", linkHover: "#bcd8f2", hairline: "#272b32",
    raised: "#191c21", sunken: "#21252b",
  }),
};

const THINKETH: PublishedTheme = {
  id: "thinketh",
  name: "Thinketh",
  description: "A gilded title page, with your tree in turning rings.",
  fonts: { body: NEWSREADER, heading: NEWSREADER },
  light: fromRoles({
    bg: "#faf6e8", ink: "#15120c", soft: "#4b4434", muted: "#6b6350", heading: "#15120c",
    link: "#7d5f17", linkHover: "#5c4510", hairline: "rgba(138, 106, 28, 0.28)",
    raised: "#fffcf1", sunken: "#f4eedb",
  }),
  dark: fromRoles({
    bg: "#0a0908", ink: "#faf6e8", soft: "#c8bfa6", muted: "#978e77", heading: "#faf6e8",
    link: "#d4af57", linkHover: "#ffe9a8", hairline: "rgba(212, 175, 87, 0.24)",
    raised: "#13110c", sunken: "#1a1710",
  }),
};

const GROWTH_RINGS: PublishedTheme = {
  id: "growth-rings",
  name: "Growth Rings",
  description: "One ring for each article, the oldest at the center.",
  fonts: { body: NEWSREADER, heading: NEWSREADER },
  light: fromRoles({
    bg: "#f8f4e7", ink: "#17140e", soft: "#4f4838", muted: "#6b6350", heading: "#17140e",
    link: "#7c5d10", linkHover: "#59420a", hairline: "rgba(23, 20, 14, 0.14)",
    raised: "#fffcf2", sunken: "#f1ecdc",
  }),
  dark: fromRoles({
    bg: "#0b0a08", ink: "#f4eedb", soft: "#c9c1aa", muted: "#968e77", heading: "#f4eedb",
    link: "#d4af57", linkHover: "#e9cd8a", hairline: "rgba(244, 238, 219, 0.13)",
    raised: "#14120d", sunken: "#1b1812",
  }),
};

export const STARTING_THEMES: Record<ThemeId, PublishedTheme> = {
  classic: CLASSIC,
  thinketh: THINKETH,
  "growth-rings": GROWTH_RINGS,
};
