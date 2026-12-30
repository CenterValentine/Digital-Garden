import "server-only";

/**
 * The in-app chat's site-theme tools: the same operations as the MCP
 * `garden_theme_*` tools (lib/domain/publishing/themes/server/ai.ts), so the
 * two can't drift. Publishing also pauses for the user's approval.
 *
 * Schemas describe shape; execute judges — a wrong word comes back as a reply
 * the model can act on.
 */

import { randomBytes } from "node:crypto";
import { tool } from "ai";
import { z } from "zod/v4";
import { logger } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { imageBlock } from "@/lib/domain/mcp/media";
import {
  themeCreate,
  themeImage,
  themePreview,
  themePublish,
  themeRead,
  themeWrite,
  type ThemeOpResult,
  type ThemeToolNames,
} from "@/lib/domain/publishing/themes/server/ai";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import type { ThemeShot } from "./theme-metadata";

const NAMES: ThemeToolNames = {
  read: "read_site_theme",
  create: "create_site_theme",
  write: "write_site_theme",
  preview: "preview_site_theme",
  publish: "publish_site_theme",
};

export interface SiteThemeToolsContext {
  userId: string;
  /** This app's address, for preview and undo links. */
  origin: string;
  /** Whether the model can be shown pictures. */
  vision: boolean;
}

/** The words for the model, or why there is nothing to say. */
async function answer(name: string, run: () => Promise<ThemeOpResult>): Promise<string> {
  try {
    return (await run()).text;
  } catch (error) {
    logger.warn({ layer: "ai", event: `chat:${name}_caught`, summary: `${name} failed`, error });
    return "That didn't work just now, and nothing on the live site changed.";
  }
}

/** Keep screenshots as links: the transcript must not hold pixels. */
async function upload(userId: string, images: NonNullable<ThemeOpResult["images"]>): Promise<ThemeShot[]> {
  const storage = await getUserStorageProvider(userId);
  return Promise.all(
    images.map(async (image) => {
      const key = `ai-screenshots/${userId}/${Date.now()}-${randomBytes(6).toString("hex")}.jpg`;
      const url = await storage.uploadFile(key, Buffer.from(image.data, "base64"), "image/jpeg");
      return { url, mediaType: "image/jpeg", label: image.label };
    }),
  );
}

/** An image file of the user's own, as bytes. */
async function ownImage(userId: string, contentId: string): Promise<Buffer | null> {
  const owned = await prisma.contentNode.findFirst({
    where: { id: contentId, ownerId: userId, deletedAt: null, contentType: "file" },
    select: { id: true },
  });
  const block = owned ? await imageBlock(userId, contentId) : null;
  return block ? Buffer.from(block.data, "base64") : null;
}

const USES = ["store", "logo", "logo-dark", "background"] as const;
const MODES = ["both", "light", "dark"] as const;
const PAGES = ["front", "directory", "article"] as const;
const SIZES = ["desktop", "tablet", "phone"] as const;

const isOneOf = <T extends string>(list: readonly T[], value: string | undefined): value is T | undefined =>
  value === undefined || (list as readonly string[]).includes(value);

export function createSiteThemeTools(ctx: SiteThemeToolsContext) {
  const { userId, origin } = ctx;
  return {
    read_site_theme: tool({
      description:
        "Read the look of the user's published sites. No arguments: list their sites. site: its saved and built-in themes, pages, parts and the design guide. themeId: one theme's whole draft, with its revision.",
      inputSchema: z.object({
        site: z.string().optional().describe("The site's address name or id."),
        themeId: z.string().optional(),
        guide: z.boolean().optional().describe("Include the design guide. Default: with a site."),
      }),
      execute: (args) => answer("read_site_theme", () => themeRead(userId, args, NAMES)),
    }),
    create_site_theme: tool({
      description:
        "Make a new theme by copying one: classic, thinketh, growth-rings or a saved theme's id. Only for a new design; to change a theme, use write_site_theme (versions are kept automatically).",
      inputSchema: z.object({
        site: z.string().describe("The site's address name or id."),
        name: z.string().describe("Its own name, not a version."),
        copy: z.string(),
      }),
      execute: (args) => answer("create_site_theme", () => themeCreate(userId, args, origin, NAMES)),
    }),
    write_site_theme: tool({
      description:
        "Change or rewrite a theme's draft; the live site doesn't change. Read it first, and pass its revision. Returns warnings, anything removed for safety, and the preview link to give the user.",
      inputSchema: z.object({
        themeId: z.string(),
        revision: z.number(),
        patch: z.record(z.string(), z.unknown()).optional().describe("Values to change, as in the guide; null resets."),
        content: z.record(z.string(), z.unknown()).optional().describe("Replace the whole draft. Not with patch."),
        replace: z
          .array(z.object({ field: z.string(), find: z.string(), with: z.string() }))
          .optional()
          .describe("Exact-text fixes. field: css, bandHtml or backgroundHtml; find must occur once."),
        name: z.string().optional().describe("Rename the theme."),
      }),
      execute: (args) =>
        answer("write_site_theme", async () => {
          const fields = ["css", "bandHtml", "backgroundHtml"] as const;
          if (args.replace?.some((fix) => !isOneOf(fields, fix.field))) {
            return { text: `replace.field is one of: ${fields.join(", ")}. Nothing was changed.`, data: {} };
          }
          return themeWrite(userId, args as Parameters<typeof themeWrite>[1], origin, NAMES);
        }),
    }),
    add_theme_image: tool({
      description:
        "Add a picture to a theme's draft, from exactly one of svg, sourceUrl (https) or contentId (an image in the garden). use: store (default; for CSS or HTML), logo, logo-dark or background.",
      inputSchema: z.object({
        themeId: z.string(),
        use: z.string().optional(),
        revision: z.number().optional().describe("Needed unless use is store."),
        svg: z.string().optional(),
        sourceUrl: z.string().optional(),
        contentId: z.string().optional(),
        mode: z.string().optional().describe("Background only: both, light or dark."),
      }),
      execute: ({ use, mode, ...args }) =>
        answer("add_theme_image", async () => {
          if (!isOneOf(USES, use) || !isOneOf(MODES, mode)) {
            return { text: `use is one of: ${USES.join(", ")}. mode is one of: ${MODES.join(", ")}.`, data: {} };
          }
          return themeImage(userId, { ...args, use, mode }, origin, (id) => ownImage(userId, id), NAMES);
        }),
    }),
    preview_site_theme: tool({
      description:
        "See a draft: returns its private preview link (give it to the user) and, if you can see pictures, screenshots of the front, directory and article pages on desktop, tablet and phone, light and dark. Publishing needs the whole set, so leave page and size out before publishing.",
      inputSchema: z.object({
        themeId: z.string(),
        page: z.string().optional().describe("front, directory or article."),
        size: z.string().optional().describe("desktop, tablet or phone."),
        compare: z.boolean().optional().describe("Live design beside the draft."),
        fullPage: z.boolean().optional(),
        linkOnly: z.boolean().optional(),
      }),
      execute: async ({ page, size, linkOnly, ...args }) => {
        if (!isOneOf(PAGES, page) || !isOneOf(SIZES, size)) {
          return `page is one of: ${PAGES.join(", ")}. size is one of: ${SIZES.join(", ")}.`;
        }
        try {
          // A model that can't see gets the link only, and so can't publish unseen.
          let shots: ThemeShot[] = [];
          const outcome = await themePreview(userId, { ...args, page, size, linkOnly: linkOnly || !ctx.vision }, origin, NAMES, async (images) => {
            shots = await upload(userId, images);
          });
          if (!outcome.images) {
            return ctx.vision ? outcome.text : `${outcome.text}\nYou can't see pictures, so the user looks and publishes from the Design dialog.`;
          }
          return { ok: true as const, text: outcome.text, images: shots };
        } catch (error) {
          logger.warn({ layer: "ai", event: "chat:preview_site_theme_caught", summary: "preview_site_theme failed", error });
          return "I couldn't take the screenshots just now. The draft is unchanged.";
        }
      },
    }),
    publish_site_theme: tool({
      description:
        "Make a theme's draft live on the user's public site. Only after preview_site_theme showed you this revision and you checked it. The user approves it first.",
      needsApproval: true,
      inputSchema: z.object({ themeId: z.string(), revision: z.number() }),
      execute: (args) => answer("publish_site_theme", () => themePublish(userId, args, origin, NAMES)),
    }),
  };
}
