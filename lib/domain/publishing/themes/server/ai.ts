import "server-only";

/**
 * What an AI can do with a site's theme (PUBLISHED-THEMES-PLAN §8). The MCP
 * tools and the garden's own chat both call these, so they can't drift.
 *
 * Every write lands in a draft. Only `publish` changes the live site, and only
 * after the draft's current revision has been screenshotted.
 *
 * Claude Code shows a tool's structured data and not its text, so every fact an
 * AI acts on is in `data` as well.
 */
import sharp from "sharp";
import { prisma } from "@/lib/database/client";
import { validateExternalUrl } from "@/lib/domain/content/external-validation";
import { readerFetch } from "@/lib/domain/reader/server/http";
import { loadNewest } from "../../site-listing";
import { loadSectionPaths } from "@/lib/domain/tenancy/publish-destination";
import { LIMITS } from "../contract";
import { ignoredKeys, PAGE_SIZES, themeGuide } from "../guide";
import { PART_IDS, PAGE_KINDS } from "../parts";
import { previewPath } from "../preview-path";
import { SAMPLE_SEGMENT } from "../samples";
import { STARTING_THEMES } from "../starting";
import { THEME_IDS, type ThemeId } from "../types";
import { addThemeImage, listThemeImages } from "./images";
import { takeShots, type Shot } from "./screenshots";
import {
  createTheme,
  fullParts,
  listThemes,
  loadLinkTargets,
  markPreviewed,
  ownedSite,
  previewLink,
  publishTheme,
  readTheme,
  siteLook,
  ThemeError,
  writeTheme,
  type ThemeDetail,
  type ThemeWrite,
} from "./store";

export interface ThemeOpImage {
  /** Base64 JPEG. */
  data: string;
  label: string;
}

export interface ThemeOpResult {
  /** The request wasn't carried out; `text` says why. */
  refused?: boolean;
  text: string;
  data: Record<string, unknown>;
  images?: ThemeOpImage[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What each operation is called where the AI is, so the messages name real tools. */
export interface ThemeToolNames {
  read: string;
  create: string;
  write: string;
  preview: string;
  publish: string;
}

export const MCP_THEME_TOOLS: ThemeToolNames = {
  read: "garden_theme_read",
  create: "garden_theme_create",
  write: "garden_theme_write",
  preview: "garden_theme_preview",
  publish: "garden_theme_publish",
};

const refused = (text: string, data: Record<string, unknown> = {}): ThemeOpResult => ({
  refused: true,
  text,
  data: { refused: true, reason: text, ...data },
});

/** A refusal for the expected failures; anything else is thrown on. */
async function guard(run: () => Promise<ThemeOpResult>): Promise<ThemeOpResult> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof ThemeError) return refused(error.message);
    throw error;
  }
}

function themeRef(id: string, names: ThemeToolNames): string {
  if (!UUID.test(id)) throw new ThemeError(`themeId must be a theme's id from ${names.read}.`, 404);
  return id;
}

async function sites(userId: string) {
  return prisma.tenant.findMany({
    where: { ownerId: userId },
    select: { id: true, slug: true, displayName: true },
    orderBy: { displayName: "asc" },
  });
}

async function findSite(userId: string, ref: string) {
  const value = ref.trim();
  if (UUID.test(value)) return ownedSite(userId, value);
  const found = await prisma.tenant.findFirst({
    where: { ownerId: userId, slug: value.toLowerCase() },
    select: { id: true },
  });
  if (!found) {
    const all = await sites(userId);
    throw new ThemeError(`No site called "${value}". Your sites: ${all.map((s) => s.slug).join(", ") || "none yet"}.`, 404);
  }
  return ownedSite(userId, found.id);
}

async function linkFor(userId: string, themeId: string, origin: string) {
  const { token, expiresAt } = await previewLink(userId, themeId);
  return { token, expiresAt, url: `${origin.replace(/\/+$/, "")}${previewPath(token)}` };
}

const linkLine = (url: string) => `Preview link (give it to the owner; it shows the draft, not the live site): ${url}`;

const builtIns = () => THEME_IDS.map((id) => ({ id, name: STARTING_THEMES[id].name, look: STARTING_THEMES[id].description }));

export function themeRead(
  userId: string,
  input: { site?: string; themeId?: string; guide?: boolean },
  names: ThemeToolNames = MCP_THEME_TOOLS,
): Promise<ThemeOpResult> {
  return guard(async () => {
    if (input.themeId) {
      const theme = await readTheme(userId, themeRef(input.themeId, names));
      const images = await listThemeImages(userId, theme.tenantId);
      const data = {
        theme: {
          id: theme.id,
          name: theme.name,
          startingTheme: theme.startingTheme,
          revision: theme.revision,
          previewed: theme.previewedRevision === theme.revision,
          live: theme.live,
          content: theme.content,
        },
        notes: theme.notes,
        siteParts: theme.siteParts,
        siteBrand: theme.siteBrand,
        images,
        ...(input.guide ? { guide: themeGuide() } : {}),
      };
      return { text: JSON.stringify(data, null, 1), data };
    }
    if (!input.site) {
      const all = await sites(userId);
      const data = { sites: all.map((s) => ({ id: s.id, site: s.slug, name: s.displayName })) };
      return {
        text: all.length
          ? `Your sites (pass one as \`site\`):\n${all.map((s) => `- ${s.slug} (${s.displayName})`).join("\n")}`
          : "You have no published sites yet. The owner makes one in Settings → Sites & Domains.",
        data,
      };
    }
    const site = await findSite(userId, input.site);
    const [themes, targets, look] = await Promise.all([
      listThemes(userId, site.id),
      loadLinkTargets(userId, site.id),
      siteLook(userId, site.id),
    ]);
    const data = {
      site: { id: site.id, site: site.slug, name: site.displayName },
      builtInThemes: builtIns(),
      savedThemes: themes.themes.map((t) => ({ id: t.id, name: t.name, live: t.live, startingTheme: t.startingTheme })),
      copyableFromOtherSites: themes.copyableElsewhere,
      onTheSiteNow: themes.liveThemeId ? { themeId: themes.liveThemeId } : { builtIn: themes.builtIn },
      parts: fullParts(look.parts),
      brand: targets.brand,
      sections: targets.sections,
      articles: targets.items.slice(0, 40),
      pageSizes: PAGE_SIZES,
      ...(input.guide === false ? {} : { guide: themeGuide() }),
    };
    const lines = [
      `Site "${site.displayName}" (${site.slug}).`,
      `Built-in themes (copy one to change it): ${builtIns().map((t) => `${t.id}: ${t.look}`).join(" ")}`,
      themes.themes.length
        ? `Saved themes: ${themes.themes.map((t) => `${t.name} ${t.id}${t.live ? " (live)" : ""}`).join("; ")}.`
        : `No saved themes yet. Make one with ${names.create}.`,
      JSON.stringify({ parts: data.parts, brand: data.brand, sections: data.sections, articles: data.articles }),
      ...(data.guide ? ["", data.guide] : []),
    ];
    return { text: lines.join("\n"), data };
  });
}

/** The short account of a draft that every write returns. */
async function draftResult(
  { userId, origin, names }: { userId: string; origin: string; names: ThemeToolNames },
  theme: ThemeDetail,
  lead: string,
  extra: Record<string, unknown> = {},
): Promise<ThemeOpResult> {
  const link = await linkFor(userId, theme.id, origin);
  const removed = theme.notes.filter((n) => n.level === "removed");
  const warnings = theme.notes.filter((n) => n.level === "warning");
  const data = {
    themeId: theme.id,
    name: theme.name,
    revision: theme.revision,
    previewUrl: link.url,
    removed,
    warnings,
    ...extra,
  };
  const text = [
    `${lead} themeId ${theme.id}, revision ${theme.revision}. It is a draft; the live site hasn't changed.`,
    removed.length ? `Removed for safety:\n${removed.map((n) => `- ${n.part}: ${n.message}`).join("\n")}` : "",
    warnings.length ? `Warnings:\n${warnings.map((n) => `- ${n.part}: ${n.message}`).join("\n")}` : "",
    Array.isArray(extra.ignored) && extra.ignored.length
      ? `Not part of a theme, so not saved: ${(extra.ignored as string[]).join(", ")}`
      : "",
    linkLine(link.url),
    `Next: ${names.preview} to see it.`,
  ]
    .filter(Boolean)
    .join("\n");
  return { text, data };
}

export function themeCreate(
  userId: string,
  input: { site: string; name: string; copy: string },
  origin: string,
  names: ThemeToolNames = MCP_THEME_TOOLS,
): Promise<ThemeOpResult> {
  return guard(async () => {
    const site = await findSite(userId, input.site);
    const copy = input.copy.trim();
    const builtIn = (THEME_IDS as readonly string[]).includes(copy);
    if (!builtIn && !UUID.test(copy)) {
      return refused(`copy must be a built-in theme (${THEME_IDS.join(", ")}) or a saved theme's id.`);
    }
    const theme = await createTheme(userId, {
      tenantId: site.id,
      name: input.name,
      from: builtIn ? { builtIn: copy as ThemeId } : { themeId: copy },
      by: "ai",
    });
    return draftResult({ userId, origin, names }, theme, `Made "${theme.name}" for ${site.slug}.`);
  });
}

/** Part ids the theme stores but no page has. */
function unknownParts(sent: unknown): string[] {
  const parts = (sent as { parts?: Record<string, { id?: string }[]> } | undefined)?.parts;
  if (!parts) return [];
  return PAGE_KINDS.flatMap((kind) =>
    (parts[kind] ?? [])
      .filter((part) => !(PART_IDS[kind] as readonly string[]).includes(part.id ?? ""))
      .map((part) => `parts.${kind} "${part.id}"`),
  );
}

export function themeWrite(
  userId: string,
  input: ThemeWrite & { themeId: string },
  origin: string,
  names: ThemeToolNames = MCP_THEME_TOOLS,
): Promise<ThemeOpResult> {
  return guard(async () => {
    const { themeId, ...write } = input;
    if (write.patch === undefined && write.content === undefined && !write.replace?.length && write.name === undefined) {
      return refused("Give patch, content, replace or name: there was nothing to change.");
    }
    if (write.patch !== undefined && write.content !== undefined) {
      return refused("Give patch (change some values) or content (replace the whole theme), not both.");
    }
    const theme = await writeTheme(userId, themeRef(themeId, names), write);
    const sent = write.content ?? write.patch;
    const ignored = [...ignoredKeys(sent, theme.content), ...unknownParts(sent)];
    return draftResult({ userId, origin, names }, theme, `Saved "${theme.name}".`, { ignored });
  });
}

export interface ThemeImageInput {
  themeId: string;
  use?: "store" | "logo" | "logo-dark" | "background";
  revision?: number;
  svg?: string;
  base64?: string;
  sourceUrl?: string;
  contentId?: string;
  /** Background only. Attachment, fit and opacity are set afterwards, in the draft's layers. */
  mode?: "both" | "light" | "dark";
}

const BASE64_MAX_BYTES = 2 * 1024 * 1024;

export function themeImage(
  userId: string,
  input: ThemeImageInput,
  origin: string,
  /** The bytes of a file in the garden the caller may reach, or null. */
  loadGardenFile: (contentId: string) => Promise<Buffer | null>,
  names: ThemeToolNames = MCP_THEME_TOOLS,
): Promise<ThemeOpResult> {
  return guard(async () => {
    const theme = await readTheme(userId, themeRef(input.themeId, names));
    const use = input.use ?? "store";
    const given = [input.svg, input.base64, input.sourceUrl, input.contentId].filter((v) => v !== undefined);
    if (given.length !== 1) return refused("Give exactly one of svg, base64, sourceUrl or contentId.");
    if (use !== "store" && input.revision === undefined) {
      return refused(`revision is required to put the picture in the draft. Read it from ${names.read}.`);
    }
    if (use !== "store" && input.revision !== theme.revision) {
      return refused("This theme changed since you last read it. Read it again, then add the picture.");
    }
    if (use === "background" && theme.content.layers.length >= LIMITS.layers) {
      return refused(`A theme holds at most ${LIMITS.layers} background layers. Remove one with ${names.write}.`);
    }

    let bytes: Buffer;
    if (input.svg !== undefined) {
      bytes = Buffer.from(input.svg, "utf8");
    } else if (input.base64 !== undefined) {
      bytes = Buffer.from(input.base64, "base64");
      if (bytes.length > BASE64_MAX_BYTES) return refused("Image data is at most 2 MB. Use sourceUrl for a larger picture.");
    } else if (input.sourceUrl !== undefined) {
      const check = validateExternalUrl(input.sourceUrl);
      if (!check.valid) return refused(`sourceUrl refused: ${check.error ?? "not a public https address"}.`);
      try {
        // Checks every redirect, and what each host name resolves to.
        bytes = (await readerFetch(input.sourceUrl, { maxBytes: LIMITS.imageBytes })).body;
      } catch (error) {
        return refused(`sourceUrl couldn't be downloaded: ${error instanceof Error ? error.message : "unknown error"}.`);
      }
    } else {
      const file = await loadGardenFile(input.contentId as string);
      if (!file) return refused("That file isn't an image you can reach in the garden.");
      bytes = file;
    }

    const image = await addThemeImage(userId, theme.tenantId, bytes);
    const data = { imageId: image.id, url: image.url, width: image.width, height: image.height };
    if (use === "store") {
      return {
        text: `Added the picture. Use it as ${image.url} in CSS or HTML, or its id ${image.id} in a layer.`,
        data,
      };
    }
    const patch =
      use === "background"
        ? {
            layers: [
              ...theme.content.layers,
              { image: image.id, mode: input.mode ?? "both" },
            ],
          }
        : { brand: use === "logo" ? { logoLight: image.id } : { logoDark: image.id } };
    const written = await writeTheme(userId, theme.id, { revision: theme.revision, patch });
    const what = use === "background" ? "a background layer" : use === "logo" ? "the logo" : "the dark-mode logo";
    return draftResult({ userId, origin, names }, written, `Added the picture as ${what}.`, data);
  });
}

const PAGES = ["front", "directory", "article"] as const;
type PreviewPage = (typeof PAGES)[number];
type PreviewSize = (typeof PAGE_SIZES)[number]["screen"];

/** Which page of each kind to look at: the fullest section and its newest article. */
export async function previewTargets(tenantId: string): Promise<Record<PreviewPage, { path: string; sample: boolean }>> {
  const [sections, counts, pathOf] = await Promise.all([
    prisma.publicPath.findMany({
      where: { tenantId },
      select: { id: true, slug: true },
      orderBy: [{ displayOrder: "asc" }, { title: "asc" }],
    }),
    prisma.publicItem.groupBy({ by: ["pathId"], where: { tenantId, state: "published", deletedAt: null }, _count: { _all: true } }),
    loadSectionPaths(tenantId),
  ]);
  const own = new Map(counts.map((row) => [row.pathId, row._count._all]));
  const fullest = [...sections].sort((a, b) => (own.get(b.id) ?? 0) - (own.get(a.id) ?? 0))[0];
  const [article] = [
    ...(fullest ? await loadNewest(tenantId, "", { pathId: fullest.id }) : []),
    ...(await loadNewest(tenantId, "")),
  ];
  return {
    front: { path: "", sample: false },
    directory: fullest
      ? { path: pathOf(fullest.id, fullest.slug), sample: (own.get(fullest.id) ?? 0) < 3 }
      : { path: `/${SAMPLE_SEGMENT}`, sample: true },
    article: article ? { path: article.href, sample: false } : { path: `/${SAMPLE_SEGMENT}/article`, sample: true },
  };
}

const GAP = 16;
const WIDE_LIMIT = 1400;

/** Shots set out in a grid: `columns` across, in order. */
async function composite(images: Buffer[], columns: number, shrink: boolean): Promise<Buffer> {
  const sizes = await Promise.all(images.map((image) => sharp(image).metadata()));
  const width = Math.max(...sizes.map((s) => s.width ?? 1));
  const height = Math.max(...sizes.map((s) => s.height ?? 1));
  const rows = Math.ceil(images.length / columns);
  const full = await sharp({
    create: {
      width: columns * width + (columns - 1) * GAP,
      height: rows * height + (rows - 1) * GAP,
      channels: 3,
      background: { r: 128, g: 128, b: 128 },
    },
  })
    .composite(images.map((input, i) => ({ input, left: (i % columns) * (width + GAP), top: Math.floor(i / columns) * (height + GAP) })))
    .jpeg({ quality: 78 })
    .toBuffer();
  if (!shrink) return full;
  return sharp(full).resize({ width: WIDE_LIMIT, withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
}

export function themePreview(
  userId: string,
  input: { themeId: string; page?: PreviewPage; size?: PreviewSize; compare?: boolean; fullPage?: boolean; linkOnly?: boolean },
  origin: string,
  names: ThemeToolNames = MCP_THEME_TOOLS,
  /** Hands the pictures over. A draft only counts as seen if this succeeds. */
  deliver: (images: ThemeOpImage[]) => Promise<void> = async () => {},
): Promise<ThemeOpResult> {
  return guard(async () => {
    const theme = await readTheme(userId, themeRef(input.themeId, names));
    const link = await linkFor(userId, theme.id, origin);
    const base = { themeId: theme.id, revision: theme.revision, previewUrl: link.url };
    if (input.linkOnly) return { text: linkLine(link.url), data: base };

    const targets = await previewTargets(theme.tenantId);
    const pages = input.page ? [input.page] : [...PAGES];
    const screens = PAGE_SIZES.filter((s) => !input.size || s.screen === input.size);
    const looks = pages.flatMap((page) => screens.map((screen) => ({ page, screen })));
    // Light beside dark; with `compare`, the live design beside the draft on each row.
    const versions = input.compare ? [true, false] : [false];
    const shots: Shot[] = looks.flatMap(({ page, screen }) =>
      (["light", "dark"] as const).flatMap((scheme) =>
        versions.map((now) => {
          const target = targets[page];
          const query = [now ? "now=1" : "", target.sample ? "sample=1" : ""].filter(Boolean).join("&");
          return {
            url: `${link.url}${target.path}${query ? `?${query}` : ""}`,
            width: screen.width,
            height: screen.height,
            scheme,
            fullPage: input.fullPage,
          };
        }),
      ),
    );

    const shot = await takeShots(shots, userId);
    if (!shot.images) {
      return {
        text: [
          `Screenshots aren't available right now: ${shot.unavailable}.`,
          "The draft is saved. You can't publish it without seeing it: give the owner the link, and they publish from the Design dialog.",
          linkLine(link.url),
        ].join("\n"),
        data: { ...base, screenshots: false, unavailable: shot.unavailable },
      };
    }

    const each = input.compare ? 4 : 2;
    const single = looks.length === 1;
    const images = await Promise.all(
      looks.map(async ({ page, screen }, i) => ({
        label: `${page}, ${screen.screen}`,
        data: (await composite(shot.images!.slice(i * each, (i + 1) * each), 2, !single)).toString("base64"),
      })),
    );
    const broken = shot.errors.filter((e) => e.startsWith("HTTP "));
    const complete = !input.page && !input.size && broken.length === 0;
    await deliver(images);
    if (complete) await markPreviewed(userId, theme.id, theme.revision);
    const samples = pages.filter((page) => targets[page].sample);
    const layout = input.compare
      ? "Each image: light on top, dark below; the live site on the left, the draft on the right."
      : "Each image: light on the left, dark on the right.";
    return {
      text: [
        `Revision ${theme.revision}, in this order: ${images.map((i) => i.label).join("; ")}. ${layout}`,
        samples.length ? `Sample entries fill in the ${samples.join(" and ")} page, because the site has little there.` : "",
        shot.errors.length ? `Problems on the pages:\n- ${shot.errors.join("\n- ")}` : "",
        complete
          ? `You have now seen this revision, so ${names.publish} will accept it. Look carefully first: check text is readable, nothing overlaps and phones look right.`
          : "To publish, preview the whole set: leave page and size out.",
        linkLine(link.url),
      ]
        .filter(Boolean)
        .join("\n"),
      data: {
        ...base,
        screenshots: true,
        order: images.map((i) => i.label),
        layout,
        samplePages: samples,
        pageErrors: shot.errors,
        publishable: complete,
      },
      images,
    };
  });
}

export function themePublish(
  userId: string,
  input: { themeId: string; revision: number },
  origin: string,
  names: ThemeToolNames = MCP_THEME_TOOLS,
): Promise<ThemeOpResult> {
  return guard(async () => {
    const theme = await readTheme(userId, themeRef(input.themeId, names));
    if (input.revision !== theme.revision) {
      return refused(`This draft is at revision ${theme.revision}, not ${input.revision}. Read it and preview it again.`);
    }
    if (theme.previewedRevision !== theme.revision) {
      return refused(
        `Look before you publish: call ${names.preview} for this draft without page or size, then publish. If screenshots aren't available, the owner publishes from the Design dialog.`,
      );
    }
    const { versionId } = await publishTheme(userId, theme.id, { by: "ai", revision: input.revision });
    const undo = `${origin.replace(/\/+$/, "")}/settings/sites?design=${theme.tenantId}`;
    return {
      text: `"${theme.name}" is now live. Tell the owner, and that they can undo it: ${undo} → Undo last publish.`,
      data: { published: true, themeId: theme.id, versionId, undoUrl: undo },
    };
  });
}
