/**
 * The chat's site-theme tools, as far as the client needs to know them: ids,
 * the settings rows, and how a preview's pictures are read back out of the
 * transcript. No server imports; the tools are `theme-tools.ts`.
 */

export const PREVIEW_SITE_THEME = "preview_site_theme";

export const SITE_THEME_TOOL_IDS = [
  "read_site_theme",
  "create_site_theme",
  "write_site_theme",
  "add_theme_image",
  PREVIEW_SITE_THEME,
  "publish_site_theme",
] as const;

export type SiteThemeToolId = (typeof SITE_THEME_TOOL_IDS)[number];

export const SITE_THEME_TOOL_METADATA: Record<SiteThemeToolId, { name: string; description: string }> = {
  read_site_theme: {
    name: "Read Site Theme",
    description: "Read your sites' themes, pages and the design rules",
  },
  create_site_theme: {
    name: "Create Site Theme",
    description: "Make a new theme by copying one. Your live site doesn't change",
  },
  write_site_theme: {
    name: "Edit Site Theme",
    description: "Change a theme's draft. Your live site doesn't change",
  },
  add_theme_image: {
    name: "Add Theme Picture",
    description: "Add a logo or background picture to a theme's draft",
  },
  preview_site_theme: {
    name: "Preview Site Theme",
    description: "Get a private preview link and screenshots of a draft",
  },
  publish_site_theme: {
    name: "Publish Site Theme",
    description: "Make a draft live on your public site. Always asks you first",
  },
};

export interface ThemeShot {
  url: string;
  mediaType: string;
  label: string;
}

/** The screenshots a preview result still carries, or none. */
export function themeShotsOf(output: unknown): ThemeShot[] {
  const images = (output as { images?: unknown } | null | undefined)?.images;
  if (!Array.isArray(images)) return [];
  return images.filter(
    (image): image is ThemeShot =>
      typeof (image as ThemeShot)?.url === "string" &&
      // http(s) only: a provider fetches it, and `new URL()` downstream must not throw.
      /^https?:\/\/\S+$/.test((image as ThemeShot).url) &&
      typeof (image as ThemeShot).label === "string" &&
      typeof (image as ThemeShot).mediaType === "string",
  );
}
