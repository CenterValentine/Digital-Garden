/**
 * A site's theme pictures: logos and backgrounds. Copied into the site's own
 * images, so moving or deleting the original can't break the site, and no other
 * file becomes public.
 */
import { createHash } from "node:crypto";
import sharp from "sharp";
import { prisma } from "@/lib/database/client";
import { sanitizeSvg } from "@/lib/domain/content/svg-sanitizer";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import { LIMITS } from "../contract";
import { themeImageUrl } from "../resolve";
import { ownedSite, ThemeError } from "./store";

const TYPES: Record<string, string> = {
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  heif: "image/avif",
  svg: "image/svg+xml",
};

export interface ThemeImage {
  id: string;
  url: string;
  contentType: string;
  width: number | null;
  height: number | null;
  size: number;
}

const toImage = (row: { id: string; contentType: string; width: number | null; height: number | null; size: number }) => ({
  id: row.id,
  url: themeImageUrl(row.id),
  contentType: row.contentType,
  width: row.width,
  height: row.height,
  size: row.size,
});

/** What the bytes are, whatever the sender called them. */
async function inspect(input: Buffer) {
  const head = input.subarray(0, 512).toString("utf8").trimStart();
  const svg = head.startsWith("<svg") || (head.startsWith("<?xml") && input.includes("<svg"));
  const bytes = svg ? Buffer.from(sanitizeSvg(input.toString("utf8")), "utf8") : input;
  if (svg && !bytes.includes("<svg")) throw new ThemeError("That SVG couldn't be read.");
  const meta = await sharp(bytes)
    .metadata()
    .catch(() => null);
  const contentType = svg ? TYPES.svg : TYPES[meta?.format ?? ""];
  if (!meta || !contentType) throw new ThemeError("Use an SVG, PNG, JPG, WebP, AVIF or GIF picture.");
  return { bytes, contentType, width: meta.width ?? null, height: meta.height ?? null };
}

export async function addThemeImage(userId: string, tenantId: string, input: Buffer): Promise<ThemeImage> {
  await ownedSite(userId, tenantId);
  if (input.length === 0) throw new ThemeError("That file is empty.");
  if (input.length > LIMITS.imageBytes) throw new ThemeError("Pictures are at most 4 MB.");
  const { bytes, contentType, width, height } = await inspect(input);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const known = await prisma.siteThemeImage.findFirst({ where: { tenantId, sha256 } });
  if (known) return toImage(known);
  if ((await prisma.siteThemeImage.count({ where: { tenantId } })) >= LIMITS.imagesPerSite) {
    throw new ThemeError(`A site holds at most ${LIMITS.imagesPerSite} theme pictures.`, 409);
  }
  const storageKey = `site-themes/${tenantId}/${sha256}`;
  const storage = await getUserStorageProvider(userId);
  await storage.uploadFile(storageKey, bytes, contentType);
  const row = await prisma.siteThemeImage.create({
    data: { tenantId, storageKey, contentType, size: bytes.length, width, height, sha256 },
  });
  return toImage(row);
}

export async function listThemeImages(userId: string, tenantId: string): Promise<ThemeImage[]> {
  await ownedSite(userId, tenantId);
  const rows = await prisma.siteThemeImage.findMany({ where: { tenantId }, orderBy: { createdAt: "desc" } });
  return rows.map(toImage);
}

/** Public: a theme's pictures are on the visitor's page. The id can't be guessed. */
export async function loadThemeImage(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return null;
  const row = await prisma.siteThemeImage.findUnique({
    where: { id },
    include: { tenant: { select: { ownerId: true } } },
  });
  if (!row) return null;
  const storage = await getUserStorageProvider(row.tenant.ownerId);
  return { body: await storage.getFileStream(row.storageKey), contentType: row.contentType, size: row.size };
}
