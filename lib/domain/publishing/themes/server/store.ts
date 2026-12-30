/**
 * Saved themes: drafts, publishing, versions, undo and preview links
 * (PUBLISHED-THEMES-PLAN §2, §8). The dialog, the API and the AI tools all go
 * through here.
 *
 * Every function takes the acting user and checks that they own the site, so no
 * caller can forget to. Built-in themes are code, not rows: nothing here can
 * change one.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import type { SiteLook } from "@/lib/domain/platform/site-brand";
import { getUserSettings, updateUserSettings } from "@/lib/features/settings/operations";
import {
  brandSchema,
  isVersionCopyName,
  LIMITS,
  mergeContent,
  readBrand,
  readContent,
  themeContentSchema,
  type SiteBrand,
  type ThemeContent,
} from "../contract";
import { arrangeParts, PAGE_KINDS, type SiteParts } from "../parts";
import { resolveTheme, type ThemeNote } from "../resolve";
import { loadItemPath } from "@/lib/domain/tenancy/publish-destination";
import { STARTING_THEMES } from "../starting";
import { THEME_IDS, type ThemeId } from "../types";
import { themeWarnings } from "../warnings";
import { cleanTheme } from "./clean";

export class ThemeError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message);
    this.name = "ThemeError";
  }
}

export type ThemeAuthor = "user" | "ai";

const PREVIEW_DAYS = 7;
const json = (value: unknown) => value as unknown as Prisma.InputJsonValue;

const themeId = (value: string | undefined): ThemeId =>
  (THEME_IDS as readonly string[]).includes(value ?? "") ? (value as ThemeId) : "classic";

/** What a version froze, including what was live before it, for Undo. */
export interface VersionContent {
  startingTheme: ThemeId;
  theme: ThemeContent;
  parts: SiteParts;
  brand: SiteBrand;
  before: { liveVersionId: string | null; builtIn: ThemeId | null; parts: SiteParts; brand: SiteBrand };
}

export function readVersion(value: unknown): VersionContent {
  const raw = (value ?? {}) as Partial<VersionContent>;
  return {
    startingTheme: themeId(raw.startingTheme),
    theme: readContent(raw.theme),
    parts: raw.parts ?? {},
    brand: readBrand(raw.brand),
    before: {
      liveVersionId: raw.before?.liveVersionId ?? null,
      builtIn: raw.before?.builtIn ?? null,
      parts: raw.before?.parts ?? {},
      brand: readBrand(raw.before?.brand),
    },
  };
}

export async function ownedSite(userId: string, tenantId: string) {
  const tenant = await prisma.tenant.findFirst({
    where: { id: tenantId, ownerId: userId },
    select: { id: true, slug: true, displayName: true, ownerId: true, isPersonal: true },
  });
  // The same answer for "not yours" and "not there".
  if (!tenant) throw new ThemeError("That site wasn't found.", 404);
  return tenant;
}

async function ownedTheme(userId: string, id: string) {
  const theme = await prisma.siteTheme.findFirst({ where: { id, tenant: { ownerId: userId } } });
  if (!theme) throw new ThemeError("That theme wasn't found.", 404);
  return theme;
}

export async function siteLook(userId: string, tenantId: string): Promise<SiteLook> {
  const settings = await getUserSettings(userId);
  return settings.siteAppearance?.sites?.[tenantId] ?? {};
}

async function saveLook(userId: string, tenantId: string, look: SiteLook) {
  await updateUserSettings(userId, { siteAppearance: { sites: { [tenantId]: look } } });
}

/** Every part of every kind of page, so a restore is exact. */
export function fullParts(parts: SiteParts | undefined): SiteParts {
  return Object.fromEntries(PAGE_KINDS.map((kind) => [kind, arrangeParts(kind, parts?.[kind])]));
}

export async function liveState(tenantId: string) {
  const design = await prisma.siteDesign.findUnique({
    where: { tenantId },
    include: { liveVersion: { include: { theme: { select: { id: true, name: true } } } } },
  });
  return {
    brand: readBrand(design?.brand),
    version: design?.liveVersion ?? null,
  };
}

/** Image ids in a theme or brand must be this site's own. */
async function assertOwnImages(tenantId: string, content: ThemeContent) {
  const ids = [
    ...content.layers.flatMap((layer) => [layer.image, layer.phoneImage]),
    content.brand?.logoLight,
    content.brand?.logoDark,
    ...Array.from(`${content.css}\n${content.band.html}\n${content.backgroundHtml}`.matchAll(/\/theme-media\/([0-9a-f-]{36})/gi), (m) => m[1]),
  ].filter((id): id is string => !!id);
  if (ids.length === 0) return;
  const unique = [...new Set(ids)];
  const found = await prisma.siteThemeImage.count({ where: { tenantId, id: { in: unique } } });
  if (found !== unique.length) throw new ThemeError("A picture in this theme doesn't belong to this site.");
}

/** What the author is told about a draft: what was removed and what reads badly. */
export function reviewContent(startingTheme: string, content: ThemeContent): ThemeNote[] {
  const clean = cleanTheme(content);
  const { theme, notes } = resolveTheme(themeId(startingTheme), clean.content);
  return [...clean.notes, ...notes, ...themeWarnings(theme, clean.content)];
}

export async function listThemes(userId: string, tenantId: string) {
  await ownedSite(userId, tenantId);
  const [themes, elsewhere, live, look] = await Promise.all([
    prisma.siteTheme.findMany({ where: { tenantId }, orderBy: { updatedAt: "desc" } }),
    prisma.siteTheme.findMany({
      where: { tenant: { ownerId: userId }, tenantId: { not: tenantId } },
      select: { id: true, name: true, tenant: { select: { displayName: true } } },
      orderBy: { updatedAt: "desc" },
    }),
    liveState(tenantId),
    siteLook(userId, tenantId),
  ]);
  return {
    themes: themes.map((theme) => {
      const resolved = resolveTheme(themeId(theme.startingTheme), readContent(theme.draft)).theme;
      return {
        id: theme.id,
        name: theme.name,
        startingTheme: themeId(theme.startingTheme),
        updatedAt: theme.updatedAt.toISOString(),
        live: live.version?.themeId === theme.id,
        swatch: {
          light: { bg: resolved.light.bg, title: resolved.light.title, link: resolved.light.link },
          dark: { bg: resolved.dark.bg, title: resolved.dark.title, link: resolved.dark.link },
        },
      };
    }),
    copyableElsewhere: elsewhere.map((theme) => ({ id: theme.id, name: theme.name, site: theme.tenant.displayName })),
    liveThemeId: live.version?.themeId ?? null,
    builtIn: themeId(look.theme),
    canUndo: !!live.version,
  };
}

export async function readTheme(userId: string, id: string) {
  const theme = await ownedTheme(userId, id);
  const [live, look, versions] = await Promise.all([
    liveState(theme.tenantId),
    siteLook(userId, theme.tenantId),
    prisma.siteThemeVersion.findMany({
      where: { themeId: id },
      orderBy: { publishedAt: "desc" },
      take: 20,
      select: { id: true, publishedBy: true, publishedAt: true },
    }),
  ]);
  const content = readContent(theme.draft);
  return {
    id: theme.id,
    tenantId: theme.tenantId,
    name: theme.name,
    startingTheme: themeId(theme.startingTheme),
    revision: theme.draftRevision,
    previewedRevision: theme.previewedRevision,
    content,
    /** What the site has now, which the draft's waiting changes sit on top of. */
    siteParts: fullParts(look.parts),
    siteBrand: live.brand,
    notes: reviewContent(theme.startingTheme, content),
    live: live.version?.themeId === theme.id,
    liveVersionId: live.version?.themeId === theme.id ? live.version.id : null,
    versions: versions.map((v) => ({ id: v.id, by: v.publishedBy, at: v.publishedAt.toISOString() })),
  };
}

export type ThemeDetail = Awaited<ReturnType<typeof readTheme>>;

function cleanName(name: string): string {
  const trimmed = name.replace(/\s+/g, " ").trim();
  if (!trimmed) throw new ThemeError("Give the theme a name.");
  if (trimmed.length > LIMITS.nameLength) throw new ThemeError(`Names are at most ${LIMITS.nameLength} characters.`);
  if (THEME_IDS.some((id) => STARTING_THEMES[id].name.toLowerCase() === trimmed.toLowerCase())) {
    throw new ThemeError(`"${trimmed}" is a built-in theme's name. Pick another.`, 409);
  }
  return trimmed;
}

async function assertFreeName(tenantId: string, name: string, except?: string) {
  const taken = await prisma.siteTheme.findFirst({
    where: { tenantId, name: { equals: name, mode: "insensitive" }, ...(except ? { id: { not: except } } : {}) },
    select: { id: true },
  });
  if (taken) throw new ThemeError(`This site already has a theme called "${name}".`, 409);
}

export type ThemeSource = { builtIn: ThemeId } | { themeId: string };

export async function createTheme(
  userId: string,
  input: { tenantId: string; name: string; from: ThemeSource; by?: ThemeAuthor },
) {
  await ownedSite(userId, input.tenantId);
  const name = cleanName(input.name);
  let startingTheme: ThemeId;
  let draft: ThemeContent;
  let sourceName: string;
  if ("themeId" in input.from) {
    const source = await ownedTheme(userId, input.from.themeId);
    startingTheme = themeId(source.startingTheme);
    // A copy takes the design, not what belongs to the site.
    const { brand: _brand, parts: _parts, ...design } = readContent(source.draft);
    draft = themeContentSchema.parse(design);
    // Pictures live per site, so a copy from another site leaves them behind.
    if (source.tenantId !== input.tenantId) draft = { ...draft, layers: draft.layers.filter((layer) => !layer.image) };
    sourceName = source.name;
  } else {
    startingTheme = themeId(input.from.builtIn);
    draft = themeContentSchema.parse({});
    sourceName = STARTING_THEMES[startingTheme].name;
  }
  if (input.by === "ai" && isVersionCopyName(name, [sourceName])) {
    throw new ThemeError(
      `"${name}" reads like a saved copy of "${sourceName}". Versions are kept automatically, so change "${sourceName}" itself. A new theme needs a name of its own.`,
      409,
    );
  }
  await assertFreeName(input.tenantId, name);
  if ((await prisma.siteTheme.count({ where: { tenantId: input.tenantId } })) >= LIMITS.themesPerSite) {
    throw new ThemeError(`A site holds at most ${LIMITS.themesPerSite} themes. Delete one first.`, 409);
  }
  const theme = await prisma.siteTheme.create({
    data: { tenantId: input.tenantId, name, startingTheme, draft: json(draft) },
  });
  return readTheme(userId, theme.id);
}

export interface ThemeWrite {
  /** The draft revision the writer last read. */
  revision: number;
  /** Change some values and leave the rest. `null` returns one to the starting theme's. */
  patch?: Record<string, unknown>;
  /** Replace the whole draft. */
  content?: unknown;
  /** Fix exact text inside the CSS or HTML without sending all of it. */
  replace?: { field: "css" | "bandHtml" | "backgroundHtml"; find: string; with: string }[];
  name?: string;
}

function applyWrite(current: ThemeContent, write: ThemeWrite): ThemeContent {
  let next: unknown = write.content !== undefined ? write.content : current;
  if (write.patch) next = mergeContent(next as ThemeContent, write.patch);
  const parsed = themeContentSchema.safeParse(next);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ThemeError(`${issue.path.join(".") || "theme"}: ${issue.message}`);
  }
  let content = parsed.data;
  for (const edit of write.replace ?? []) {
    const text =
      edit.field === "css" ? content.css : edit.field === "bandHtml" ? content.band.html : content.backgroundHtml;
    const count = edit.find ? text.split(edit.find).length - 1 : 0;
    if (count !== 1) {
      throw new ThemeError(
        count === 0
          ? `The text to replace wasn't found in ${edit.field}. Read the theme again.`
          : `The text to replace appears ${count} times in ${edit.field}. Include more around it.`,
        409,
      );
    }
    const replaced = text.replace(edit.find, () => edit.with);
    content =
      edit.field === "css"
        ? { ...content, css: replaced }
        : edit.field === "bandHtml"
          ? { ...content, band: { ...content.band, html: replaced } }
          : { ...content, backgroundHtml: replaced };
    content = themeContentSchema.parse(content);
  }
  return content;
}

export async function writeTheme(userId: string, id: string, write: ThemeWrite) {
  const theme = await ownedTheme(userId, id);
  if (write.revision !== theme.draftRevision) {
    throw new ThemeError("This theme changed since you last read it. Read it again, then make the change.", 409);
  }
  const content = applyWrite(readContent(theme.draft), write);
  await assertOwnImages(theme.tenantId, content);
  let name: string | undefined;
  if (write.name !== undefined && write.name !== theme.name) {
    name = cleanName(write.name);
    await assertFreeName(theme.tenantId, name, theme.id);
  }
  // Guarded on the revision, so two writers can't both win.
  const { count } = await prisma.siteTheme.updateMany({
    where: { id, draftRevision: write.revision },
    data: { draft: json(content), draftRevision: { increment: 1 }, ...(name ? { name } : {}) },
  });
  if (count === 0) throw new ThemeError("This theme changed while you were saving. Read it again.", 409);
  await prisma.sitePreviewToken.updateMany({ where: { themeId: id }, data: { expiresAt: previewExpiry() } });
  return readTheme(userId, id);
}

export async function deleteTheme(userId: string, id: string) {
  const theme = await ownedTheme(userId, id);
  const live = await liveState(theme.tenantId);
  if (live.version?.themeId === id) {
    throw new ThemeError("This theme is on your site now. Choose another one first, then delete it.", 409);
  }
  await prisma.siteTheme.delete({ where: { id } });
}

async function setLive(tenantId: string, liveVersionId: string | null, brand: SiteBrand) {
  await prisma.siteDesign.upsert({
    where: { tenantId },
    create: { tenantId, liveVersionId, brand: json(brand) },
    update: { liveVersionId, brand: json(brand) },
  });
}

/** Makes the draft live: cleaned, frozen as a version, and undoable. */
export async function publishTheme(userId: string, id: string, options: { by?: ThemeAuthor; revision?: number } = {}) {
  const theme = await ownedTheme(userId, id);
  if (options.revision !== undefined && options.revision !== theme.draftRevision) {
    throw new ThemeError("This theme changed since you last read it. Read it again before publishing.", 409);
  }
  const draft = readContent(theme.draft);
  await assertOwnImages(theme.tenantId, draft);
  const { parts: waitingParts, brand: waitingBrand, ...design } = draft;
  const clean = cleanTheme(themeContentSchema.parse(design));

  const [live, look] = await Promise.all([liveState(theme.tenantId), siteLook(userId, theme.tenantId)]);
  const beforeParts = fullParts(look.parts);
  const parts = fullParts(waitingParts ? { ...beforeParts, ...waitingParts } : beforeParts);
  const brand = brandSchema.parse({ ...live.brand, ...waitingBrand });

  const content: VersionContent = {
    startingTheme: themeId(theme.startingTheme),
    theme: clean.content,
    parts,
    brand,
    before: {
      liveVersionId: live.version?.id ?? null,
      builtIn: live.version ? null : themeId(look.theme),
      parts: beforeParts,
      brand: live.brand,
    },
  };
  const version = await prisma.siteThemeVersion.create({
    data: { themeId: id, content: json(content), publishedBy: options.by ?? "user" },
  });
  await saveLook(userId, theme.tenantId, { parts, theme: content.startingTheme });
  await setLive(theme.tenantId, version.id, brand);
  if (waitingParts || waitingBrand) {
    // Applied, so they stop waiting.
    await prisma.siteTheme.update({ where: { id }, data: { draft: json(design), draftRevision: { increment: 1 } } });
  }
  return { versionId: version.id, theme: await readTheme(userId, id) };
}

/** Puts an earlier version of a theme back on the site. */
export async function restoreVersion(userId: string, versionId: string) {
  const version = await prisma.siteThemeVersion.findFirst({
    where: { id: versionId, theme: { tenant: { ownerId: userId } } },
    include: { theme: true },
  });
  if (!version) throw new ThemeError("That version wasn't found.", 404);
  const content = readVersion(version.content);
  const tenantId = version.theme.tenantId;
  await saveLook(userId, tenantId, { parts: content.parts, theme: content.startingTheme });
  await setLive(tenantId, version.id, content.brand);
  // The draft follows, so the dialog shows what is live.
  await prisma.siteTheme.update({
    where: { id: version.themeId },
    data: { draft: json(content.theme), draftRevision: { increment: 1 } },
  });
}

/** Back to whatever was on the site before the live version. */
export async function undoPublish(userId: string, tenantId: string) {
  await ownedSite(userId, tenantId);
  const live = await liveState(tenantId);
  if (!live.version) throw new ThemeError("There is nothing to undo.", 409);
  const { before } = readVersion(live.version.content);
  const previous = before.liveVersionId
    ? await prisma.siteThemeVersion.findFirst({
        where: { id: before.liveVersionId, theme: { tenantId } },
        select: { id: true, content: true },
      })
    : null;
  const builtIn = previous ? readVersion(previous.content).startingTheme : (before.builtIn ?? "classic");
  await saveLook(userId, tenantId, { parts: before.parts, theme: builtIn });
  await setLive(tenantId, previous?.id ?? null, before.brand);
}

/** A built-in theme, as it comes. The site's logo and links stay. */
export async function applyBuiltIn(userId: string, tenantId: string, builtIn: ThemeId) {
  await ownedSite(userId, tenantId);
  await saveLook(userId, tenantId, { theme: themeId(builtIn) });
  await prisma.siteDesign.updateMany({ where: { tenantId }, data: { liveVersionId: null } });
}

/** The logo and links of a site that isn't using a saved theme. */
export async function saveSiteBrand(userId: string, tenantId: string, patch: SiteBrand) {
  await ownedSite(userId, tenantId);
  const live = await liveState(tenantId);
  const brand = brandSchema.parse({ ...live.brand, ...patch });
  await setLive(tenantId, live.version?.id ?? null, brand);
  return brand;
}

const previewExpiry = () => new Date(Date.now() + PREVIEW_DAYS * 24 * 60 * 60 * 1000);

/** The link the owner and their AI look at the draft through. One per theme. */
export async function previewLink(userId: string, id: string) {
  await ownedTheme(userId, id);
  const current = await prisma.sitePreviewToken.findFirst({
    where: { themeId: id, userId, expiresAt: { gt: new Date() } },
    select: { token: true },
  });
  const token = current?.token ?? randomBytes(24).toString("base64url");
  const expiresAt = previewExpiry();
  if (current) await prisma.sitePreviewToken.update({ where: { token }, data: { expiresAt } });
  else await prisma.sitePreviewToken.create({ data: { token, themeId: id, userId, expiresAt } });
  return { token, expiresAt: expiresAt.toISOString() };
}

export async function revokePreviewLinks(userId: string, id: string) {
  await ownedTheme(userId, id);
  await prisma.sitePreviewToken.deleteMany({ where: { themeId: id } });
}

/** For the preview pages, which need no sign-in: the token is the permission. */
export async function themeByPreviewToken(token: string) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return null;
  const row = await prisma.sitePreviewToken.findUnique({
    where: { token },
    include: { theme: { include: { tenant: true } } },
  });
  // The token stops working if the site changed hands.
  if (!row || row.expiresAt < new Date() || row.theme.tenant.ownerId !== row.userId) return null;
  return row.theme;
}

/** Records that an AI saw screenshots of this draft, which publishing requires. */
export async function markPreviewed(userId: string, id: string, revision: number) {
  await ownedTheme(userId, id);
  await prisma.siteTheme.updateMany({ where: { id, draftRevision: revision }, data: { previewedRevision: revision } });
}

/** For the link editor: the site's logo, its chosen links, and what they can point at. */
export async function loadLinkTargets(userId: string, tenantId: string) {
  const site = await ownedSite(userId, tenantId);
  const [live, sections, items] = await Promise.all([
    liveState(tenantId),
    prisma.publicPath.findMany({
      where: { tenantId },
      select: { id: true, slug: true, title: true, parentId: true },
      orderBy: [{ displayOrder: "asc" }, { title: "asc" }],
    }),
    prisma.publicItem.findMany({
      where: { tenantId, state: "published", deletedAt: null },
      select: { id: true, slug: true, publicTitle: true, pathId: true },
      orderBy: { publicTitle: "asc" },
      take: 200,
    }),
  ]);
  // One page of each kind for the preview to open on.
  const first = sections.find((s) => s.parentId === null);
  const directory = first ? `/${first.slug}` : null;
  const article = items.length > 0 ? await loadItemPath(items.find((i) => i.pathId === first?.id) ?? items[0]) : null;
  return {
    siteName: site.displayName,
    pages: { front: "", directory, article },
    brand: live.brand,
    sections: sections.map((s) => ({ id: s.id, label: s.title, top: s.parentId === null })),
    items: items.map((i) => ({ id: i.id, label: i.publicTitle || i.slug })),
  };
}
