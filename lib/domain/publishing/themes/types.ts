/**
 * What a published theme is (PUBLISHED-THEMES-PLAN §2). Pure data: a theme is
 * a list of values the page's CSS variables take, in light and in dark, plus a
 * few arrangement choices. The variables' defaults live in
 * app/published-theme.css and ARE the "Today" theme.
 */

export const THEME_IDS = ["today", "classic", "thinketh", "growth-rings"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const BAND_ARRANGEMENTS = ["none", "line", "masthead", "bar"] as const;
export type BandArrangement = (typeof BAND_ARRANGEMENTS)[number];

export const DIRECTORY_ARRANGEMENTS = ["cards", "list", "magazine", "index"] as const;
export type DirectoryArrangement = (typeof DIRECTORY_ARRANGEMENTS)[number];

/** Each key becomes `--pub-<kebab-case key>`. */
export interface ThemeColors {
  bg: string;
  /** Default text, and page titles. */
  ink: string;
  title: string;
  heading: string;
  /** Article body text. */
  body: string;
  /** Four steps of quieter text, strongest first. */
  soft: string;
  muted: string;
  subtle: string;
  faint: string;
  card: string;
  cardHover: string;
  well: string;
  chip: string;
  line: string;
  lineMid: string;
  lineStrong: string;
  link: string;
  linkHover: string;
  quoteLine: string;
  quoteInk: string;
  codeBg: string;
  codeInk: string;
  preBg: string;
  preLine: string;
  rule: string;
  tableLine: string;
  thBg: string;
  thInk: string;
}

export interface PublishedTheme {
  id: ThemeId;
  name: string;
  /** One line, shown where the owner picks a theme. */
  description: string;
  light: ThemeColors;
  dark: ThemeColors;
  /** CSS font stacks. Omitted: the app's sans, as published pages use today. */
  fonts?: { body?: string; heading?: string };
  band: BandArrangement;
  directory: DirectoryArrangement;
}
