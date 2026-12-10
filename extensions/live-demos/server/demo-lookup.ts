/**
 * Demo lookups shared by the page host (`host.ts`) and the gateway
 * (`gateway.ts`): the cached live demo behind a slug, the owner's draft behind
 * a token, and the visitor identity both log against.
 */

import { createHmac, randomBytes } from "node:crypto";
import { prisma } from "@/lib/database/client";
import { readDemoSettings } from "../lib/demo-settings";
import type { ResolvedAction } from "../lib/actions";
import type { ResolvedHook } from "../lib/outbound";
import { draftTokenUsable } from "../lib/servability";
import { readDemoSlug, rememberDemoSlug, type CachedDemo } from "./cache";
import type { DemoRecord } from "./service";

export const VISITOR_COOKIE = "dg_v";

export async function loadLiveDemo(slug: string): Promise<CachedDemo | null> {
  const cached = readDemoSlug(slug);
  if (cached !== undefined) return cached;
  const row = await prisma.demoPayload.findFirst({
    where: { slug, content: { deletedAt: null } },
    select: {
      contentId: true,
      status: true,
      expiresAt: true,
      currentReleaseId: true,
      settings: true,
      content: { select: { ownerId: true } },
    },
  });
  let value: CachedDemo | null = null;
  if (row) {
    const release = row.currentReleaseId
      ? await prisma.demoRelease.findUnique({ where: { id: row.currentReleaseId }, select: { manifest: true } })
      : null;
    const manifest = release?.manifest as { files?: CachedDemo["manifest"]; actions?: ResolvedAction[]; hooks?: ResolvedHook[] } | null;
    value = {
      contentId: row.contentId,
      ownerId: row.content.ownerId,
      slug,
      status: row.status,
      expiresAt: row.expiresAt,
      currentReleaseId: row.currentReleaseId,
      manifest: manifest?.files ?? null,
      actions: Array.isArray(manifest?.actions) ? manifest.actions : [],
      hooks: Array.isArray(manifest?.hooks) ? manifest.hooks : [],
      settings: readDemoSettings(row.settings),
    };
  }
  rememberDemoSlug(slug, value);
  return value;
}

/** The owner's draft behind `token`, or null (unknown, lapsed, not the owner's, trashed). */
export async function loadDraftDemo(token: string): Promise<DemoRecord | null> {
  const row = await prisma.demoPreviewToken.findUnique({
    where: { token },
    select: {
      expiresAt: true,
      userId: true,
      demo: {
        select: {
          contentId: true,
          slug: true,
          status: true,
          expiresAt: true,
          siteRootId: true,
          currentReleaseId: true,
          publishedAt: true,
          settings: true,
          content: { select: { ownerId: true, title: true, deletedAt: true } },
        },
      },
    },
  });
  // Only the owner's own token, and only while it lasts (D4).
  if (!row || !draftTokenUsable(row, new Date()) || row.demo.content.deletedAt || row.userId !== row.demo.content.ownerId) {
    return null;
  }
  return {
    contentId: row.demo.contentId,
    ownerId: row.demo.content.ownerId,
    title: row.demo.content.title,
    slug: row.demo.slug,
    status: row.demo.status,
    expiresAt: row.demo.expiresAt,
    siteRootId: row.demo.siteRootId,
    currentReleaseId: row.demo.currentReleaseId,
    publishedAt: row.demo.publishedAt,
    settings: readDemoSettings(row.demo.settings),
  };
}

export function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  const secret = process.env.STORAGE_ENCRYPTION_KEY ?? "live-demos";
  return createHmac("sha256", `demo-ip:${secret}`).update(ip).digest("hex").slice(0, 32);
}

export function requestIpHash(request: Request): string | null {
  return hashIp(request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null);
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

export function visitorFor(request: Request): { id: string; isNew: boolean } {
  const existing = readCookie(request, VISITOR_COOKIE);
  if (existing && /^[a-f0-9]{32}$/.test(existing)) return { id: existing, isNew: false };
  return { id: randomBytes(16).toString("hex"), isNew: true };
}
