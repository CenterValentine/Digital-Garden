/**
 * The `demo` branch of the content create route (POST /api/content/content
 * with `contentType: "demo"`), the same lazy-import pattern as `workflow`.
 *
 * Everything is validated BEFORE the node is created. The route retries a
 * create on any unique violation by changing the node's own slug, which can't
 * fix a taken demo address, so a taken address has to be caught here.
 */

import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { checkDemoSlug } from "../lib/slug";

export interface DemoCreateInput {
  slug?: string;
  expiresAt?: string | null;
  siteRootId?: string | null;
  source?: Record<string, unknown>;
}

/** Flat result (tsconfig isn't strict, so unions don't narrow): `error` set ⇒ refuse. */
export interface DemoCreateResult {
  error?: { code: string; message: string };
  payload?: { demoPayload: { create: Prisma.DemoPayloadCreateWithoutContentInput } };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function isDemoSlugTaken(slug: string): Promise<boolean> {
  const row = await prisma.demoPayload.findUnique({ where: { slug }, select: { contentId: true } });
  return Boolean(row);
}

export async function buildDemoPayloadCreate(userId: string, input: DemoCreateInput | undefined): Promise<DemoCreateResult> {
  const slug = (input?.slug ?? "").trim().toLowerCase();
  const check = checkDemoSlug(slug);
  if (!check.valid) return { error: { code: "VALIDATION_ERROR", message: check.reason ?? "Invalid address." } };
  if (await isDemoSlugTaken(slug)) {
    return { error: { code: "SLUG_TAKEN", message: `The address "${slug}" is already used by another demo.` } };
  }

  let expiresAt: Date | null = null;
  if (input?.expiresAt) {
    const parsed = new Date(input.expiresAt);
    if (Number.isNaN(parsed.getTime())) return { error: { code: "VALIDATION_ERROR", message: "expiresAt is not a date." } };
    expiresAt = parsed;
  }

  let siteRootId: string | null = null;
  if (input?.siteRootId) {
    if (!UUID_RE.test(input.siteRootId)) return { error: { code: "VALIDATION_ERROR", message: "siteRootId must be a folder id." } };
    const folder = await prisma.contentNode.findFirst({
      where: { id: input.siteRootId, ownerId: userId, deletedAt: null, contentType: "folder" },
      select: { id: true },
    });
    if (!folder) return { error: { code: "NOT_FOUND", message: "That folder wasn't found." } };
    siteRootId = folder.id;
  }

  return {
    payload: {
      demoPayload: {
        create: {
          slug,
          status: "draft",
          expiresAt,
          ...(siteRootId ? { siteRoot: { connect: { id: siteRootId } } } : {}),
          source: (input?.source ?? { kind: siteRootId ? "folder" : "blank" }) as Prisma.InputJsonValue,
          settings: {} as Prisma.InputJsonValue,
        },
      },
    },
  };
}
