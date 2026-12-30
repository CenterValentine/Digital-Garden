/**
 * What a published theme is (PUBLISHED-THEMES-PLAN §2). A theme is the values
 * the page's CSS variables take, in light and in dark, plus its fonts. How it
 * arranges a page's parts is CSS under [data-pub-theme] and the art in
 * components/public/parts.
 */

export const THEME_IDS = ["classic", "thinketh", "growth-rings"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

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
  /** CSS font stacks. Omitted: the app's sans. */
  fonts?: { body?: string; heading?: string };
}
