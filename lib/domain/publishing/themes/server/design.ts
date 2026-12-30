/**
 * What one published page wears: the live theme, or a draft when the page is
 * being previewed. The frame and every page renderer ask here, so they agree.
 */
import { cache } from "react";
import { prisma } from "@/lib/database/client";
import type { SiteLook } from "@/lib/domain/platform/site-brand";
import { readSiteLook } from "@/lib/domain/platform/site-look";
import { readBrand, readContent, type BandArrangement, type SiteBrand, type ThemeContent } from "../contract";
import type { SiteParts } from "../parts";
import { FIXED_CSS, resolvedCss, resolveTheme, themeImageUrl } from "../resolve";
import { THEME_IDS, type ThemeId } from "../types";
import { cleanTheme } from "./clean";
import { readVersion } from "./store";

export interface PageDesign {
  /** The starting theme whose layout and art the page uses. */
  themeId: ThemeId;
  /** Everything the theme adds, author's CSS included. */
  css: string;
  /** The theme's colors apply. Off for a hand-built site until its owner picks one. */
  chosen: boolean;
  look: SiteLook | undefined;
  parts: SiteParts | undefined;
  brand: SiteBrand;
  arrangement: BandArrangement;
  sticky: boolean;
  /** The author's own band, parts unfilled. Empty: the arrangement above. */
  bandHtml: string;
  backgroundDocument: string;
  layers: number;
  logo: { light?: string; dark?: string };
}

const themeId = (value: string | undefined): ThemeId =>
  (THEME_IDS as readonly string[]).includes(value ?? "") ? (value as ThemeId) : "classic";

async function logoFiles(tenantId: string, brand: SiteBrand) {
  const ids = [brand.logoLight, brand.logoDark].filter((id): id is string => !!id);
  if (ids.length === 0) return {};
  const rows = await prisma.siteThemeImage.findMany({
    where: { tenantId, id: { in: ids } },
    select: { id: true, width: true, height: true },
  });
  const light = rows.find((row) => row.id === brand.logoLight);
  const dark = rows.find((row) => row.id === brand.logoDark);
  return {
    light: light?.id,
    dark: dark?.id,
    ratio: light?.width && light.height ? Number((light.width / light.height).toFixed(3)) : 1,
  };
}

/** `previewThemeId` comes only from a preview link that was already checked. */
export const loadPageDesign = cache(async function loadPageDesign(
  tenantId: string,
  ownerId: string,
  previewThemeId?: string,
): Promise<PageDesign> {
  const [look, row] = await Promise.all([
    readSiteLook({ ownerId, tenantId }),
    prisma.siteDesign.findUnique({ where: { tenantId }, include: { liveVersion: true } }),
  ]);
  let brand = readBrand(row?.brand);
  let parts = look?.parts;
  let starting = themeId(look?.theme);
  let content: ThemeContent | null = null;

  if (previewThemeId) {
    const draft = await prisma.siteTheme.findFirst({ where: { id: previewThemeId, tenantId } });
    if (draft) {
      content = readContent(draft.draft);
      starting = themeId(draft.startingTheme);
      brand = { ...brand, ...content.brand };
      parts = { ...parts, ...content.parts };
    }
  } else if (row?.liveVersion) {
    const version = readVersion(row.liveVersion.content);
    content = version.theme;
    starting = version.startingTheme;
  }

  const clean = cleanTheme(content ?? readContent({}));
  const { theme } = resolveTheme(starting, clean.content);
  const logo = await logoFiles(tenantId, brand);
  return {
    themeId: starting,
    css: resolvedCss(theme, clean.content, logo) + clean.css + FIXED_CSS,
    chosen: !!content || look?.theme !== undefined,
    look,
    parts,
    brand,
    arrangement: clean.content.band.arrangement,
    sticky: clean.content.band.sticky,
    bandHtml: clean.band,
    backgroundDocument: clean.backgroundDocument,
    layers: clean.content.layers.length,
    logo: {
      light: logo.light ? themeImageUrl(logo.light) : undefined,
      dark: logo.dark ? themeImageUrl(logo.dark) : undefined,
    },
  };
});
