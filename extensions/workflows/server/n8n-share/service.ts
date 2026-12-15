import "server-only";

/**
 * Sharing n8n Flows (N8N-FOR-USERS-PLAN §0 D12). The owner reviews a
 * projection, then shares THAT snapshot with connected garden members.
 *
 * Rules this file holds (pinned by `pnpm n8n:share:check`):
 *   - The flow is read only through the owner's own `loadN8nFlow`; nothing
 *     here talks to n8n directly.
 *   - `snapshot` is only ever `projectWorkflowForSharing`'s output, or emptied
 *     on revoke. A share is created only when the server's fresh projection
 *     hashes the same as the one the owner reviewed.
 *   - Recipients are connected, unblocked, member-or-above garden users, and
 *     that is checked again on every read: disconnecting, blocking or a role
 *     change ends access without a separate revoke.
 *   - Revoked shares, shares of deleted flows and other people's shares all
 *     read as "not found" — one answer, so nothing reveals which.
 *   - Each recipient read is logged (`N8nFlowShareView`); the owner's are not.
 */
import { prisma } from "@/lib/database/client";
import { Prisma } from "@/lib/database/generated/prisma";
import { areConnected, isBlockedEitherWay, listConnections } from "@/lib/domain/connections/service";

import { loadN8nFlow } from "../engines/n8n/flow-edit";
import {
  projectWorkflowForSharing,
  shareProjectionHash,
  SHARE_LEVELS,
  type SharedFlowProjection,
  type ShareLevel,
  type ShareMode,
} from "./projection";

export const MEMBER_ROLES = ["owner", "admin", "member"] as const;
const EMPTY_SNAPSHOT = {} as Prisma.InputJsonValue;
const MAX_RECIPIENTS = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ShareRefusalCode = "not_found" | "bad_request" | "conflict" | "not_eligible" | "flow";

/** Flat result (this tsconfig doesn't narrow unions): `refusal` set = stop and relay it. */
export interface ShareResult<T> {
  refusal?: string;
  code?: ShareRefusalCode;
  value?: T;
}

const NOT_FOUND: ShareResult<never> = { refusal: "That shared flow isn't available.", code: "not_found" };
const NOT_ELIGIBLE =
  "You can share n8n Flows only with people you're connected to who can use n8n Flows.";

export interface SharePreview {
  title: string;
  projection: SharedFlowProjection;
  reviewHash: string;
}

export interface OwnedShareDTO {
  id: string;
  recipientId: string;
  recipientUsername: string;
  level: ShareLevel;
  mode: ShareMode;
  sharedAt: string;
  viewCount: number;
  lastViewedAt: string | null;
}

export interface ReceivedShareDTO {
  id: string;
  title: string;
  ownerUsername: string;
  level: ShareLevel;
  sharedAt: string;
}

export interface SharedFlowRead extends ReceivedShareDTO {
  isOwner: boolean;
  projection: SharedFlowProjection;
}

export interface RecipientDTO {
  userId: string;
  username: string;
}

export function isShareLevel(value: unknown): value is ShareLevel {
  return typeof value === "string" && (SHARE_LEVELS as readonly string[]).includes(value);
}

/** The garden's own hosts beyond the fixed apexes: the n8n REST host and the site URL from config. */
function ownHosts(): string[] {
  const hosts: string[] = [];
  for (const raw of [process.env.N8N_BASE_URL, process.env.NEXT_PUBLIC_SITE_URL]) {
    if (!raw) continue;
    try {
      hosts.push(new URL(raw).hostname);
    } catch {
      // not a URL: nothing to add
    }
  }
  return hosts;
}

async function isMember(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  return Boolean(user && (MEMBER_ROLES as readonly string[]).includes(user.role));
}

/** May `ownerId` share with (and may `recipientId` keep reading from) each other? */
async function pairAllowed(ownerId: string, recipientId: string): Promise<boolean> {
  if (ownerId === recipientId) return false;
  if (!(await areConnected(prisma, ownerId, recipientId))) return false;
  if (await isBlockedEitherWay(prisma, ownerId, recipientId)) return false;
  return isMember(recipientId);
}

/** What a recipient would see, and the hash the owner's Share click must echo. */
export async function previewShare(ownerId: string, contentId: string, level: ShareLevel): Promise<ShareResult<SharePreview>> {
  const loaded = await loadN8nFlow(ownerId, contentId);
  if (loaded.refusal) return { refusal: loaded.refusal, code: "flow" };
  const flow = loaded.value;
  const projection = projectWorkflowForSharing(flow.workflow as unknown as Record<string, unknown>, level, {
    webhookPath: flow.meta.webhookPath,
    credentialId: flow.meta.credentialId,
    ownHosts: ownHosts(),
  });
  return { value: { title: projection.name, projection, reviewHash: shareProjectionHash(projection) } };
}

/** The owner's connections who can receive a share (connected, unblocked, member+). */
export async function listShareRecipients(ownerId: string): Promise<RecipientDTO[]> {
  const connections = await listConnections(ownerId);
  if (connections.length === 0) return [];
  const ids = connections.map((c) => c.userId);
  const [members, blocks] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids }, role: { in: [...MEMBER_ROLES] } }, select: { id: true } }),
    prisma.userBlock.findMany({
      where: { OR: [{ blockerId: ownerId, blockedUserId: { in: ids } }, { blockedUserId: ownerId, blockerId: { in: ids } }] },
      select: { blockerId: true, blockedUserId: true },
    }),
  ]);
  const memberIds = new Set(members.map((m) => m.id));
  const blocked = new Set(blocks.flatMap((b) => [b.blockerId, b.blockedUserId]));
  return connections
    .filter((c) => memberIds.has(c.userId) && !blocked.has(c.userId))
    .map((c) => ({ userId: c.userId, username: c.username }));
}

export interface CreateShareInput {
  contentId: string;
  level: ShareLevel;
  recipientIds: string[];
  reviewHash: string;
}

/** Share the reviewed snapshot with each recipient (re-sharing replaces their snapshot). */
export async function createShares(ownerId: string, input: CreateShareInput): Promise<ShareResult<OwnedShareDTO[]>> {
  const recipientIds = [...new Set(input.recipientIds)];
  if (!UUID.test(input.contentId)) return { refusal: "contentId must be a content id.", code: "bad_request" };
  if (!isShareLevel(input.level)) return { refusal: "level must be structure or settings.", code: "bad_request" };
  if (recipientIds.length === 0 || recipientIds.length > MAX_RECIPIENTS || !recipientIds.every((id) => UUID.test(id))) {
    return { refusal: `Choose between 1 and ${MAX_RECIPIENTS} people.`, code: "bad_request" };
  }
  if (typeof input.reviewHash !== "string" || !input.reviewHash) {
    return { refusal: "Review what they'll see before sharing.", code: "bad_request" };
  }
  for (const recipientId of recipientIds) {
    if (!(await pairAllowed(ownerId, recipientId))) return { refusal: NOT_ELIGIBLE, code: "not_eligible" };
  }

  const preview = await previewShare(ownerId, input.contentId, input.level);
  if (preview.refusal) return { refusal: preview.refusal, code: preview.code };
  const { projection, title } = preview.value;
  if (shareProjectionHash(projection) !== input.reviewHash) {
    return {
      refusal: "The flow changed since you reviewed it. Review what they'll see again, then share.",
      code: "conflict",
    };
  }
  const snapshotHash = shareProjectionHash(projection);

  await prisma.$transaction(
    recipientIds.map((recipientId) =>
      prisma.n8nFlowShare.upsert({
        where: { contentId_recipientId: { contentId: input.contentId, recipientId } },
        create: {
          contentId: input.contentId,
          ownerId,
          recipientId,
          level: input.level,
          mode: "view",
          title,
          snapshot: projection as unknown as Prisma.InputJsonValue,
          snapshotHash,
        },
        update: {
          level: input.level,
          mode: "view",
          title,
          snapshot: projection as unknown as Prisma.InputJsonValue,
          snapshotHash,
          revokedAt: null,
        },
      }),
    ),
  );
  return listSharesForFlow(ownerId, input.contentId);
}

/** The owner's live shares of one flow, with how often each was opened. */
export async function listSharesForFlow(ownerId: string, contentId: string): Promise<ShareResult<OwnedShareDTO[]>> {
  if (!UUID.test(contentId)) return { refusal: "contentId must be a content id.", code: "bad_request" };
  const owned = await prisma.contentNode.findFirst({ where: { id: contentId, ownerId, deletedAt: null }, select: { id: true } });
  if (!owned) return { refusal: "No such item in your garden.", code: "not_found" };
  const rows = await prisma.n8nFlowShare.findMany({
    where: { contentId, ownerId, revokedAt: null },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      recipientId: true,
      level: true,
      mode: true,
      updatedAt: true,
      recipient: { select: { username: true } },
      _count: { select: { views: true } },
      views: { orderBy: { viewedAt: "desc" }, take: 1, select: { viewedAt: true } },
    },
  });
  return {
    value: rows.map((r) => ({
      id: r.id,
      recipientId: r.recipientId,
      recipientUsername: r.recipient.username,
      level: r.level,
      mode: r.mode,
      sharedAt: r.updatedAt.toISOString(),
      viewCount: r._count.views,
      lastViewedAt: r.views[0]?.viewedAt.toISOString() ?? null,
    })),
  };
}

/** Stop sharing: the snapshot is emptied; the row stays (with its view log) as a record. */
export async function revokeShare(ownerId: string, shareId: string): Promise<ShareResult<{ revoked: true }>> {
  if (!UUID.test(shareId)) return NOT_FOUND;
  const result = await prisma.n8nFlowShare.updateMany({
    where: { id: shareId, ownerId, revokedAt: null },
    data: { revokedAt: new Date(), snapshot: EMPTY_SNAPSHOT, snapshotHash: "" },
  });
  return result.count === 1 ? { value: { revoked: true } } : NOT_FOUND;
}

/** Flows shared with `userId` that they can still open. */
export async function listReceivedShares(userId: string): Promise<ReceivedShareDTO[]> {
  if (!(await isMember(userId))) return [];
  const rows = await prisma.n8nFlowShare.findMany({
    where: { recipientId: userId, revokedAt: null, content: { deletedAt: null } },
    orderBy: { updatedAt: "desc" },
    select: { id: true, ownerId: true, title: true, level: true, updatedAt: true, owner: { select: { username: true } } },
  });
  const out: ReceivedShareDTO[] = [];
  for (const r of rows) {
    if (!(await pairAllowed(r.ownerId, userId))) continue;
    out.push({ id: r.id, title: r.title, ownerUsername: r.owner.username, level: r.level, sharedAt: r.updatedAt.toISOString() });
  }
  return out;
}

/**
 * Open one share. The owner may read their own (not logged); the recipient
 * reads only while the pair is still allowed, and each read is logged.
 */
export async function readShare(userId: string, shareId: string, via: "app" | "mcp"): Promise<ShareResult<SharedFlowRead>> {
  if (!UUID.test(shareId)) return NOT_FOUND;
  const share = await prisma.n8nFlowShare.findFirst({
    where: {
      id: shareId,
      revokedAt: null,
      content: { deletedAt: null },
      OR: [{ ownerId: userId }, { recipientId: userId }],
    },
    select: {
      id: true,
      ownerId: true,
      recipientId: true,
      title: true,
      level: true,
      updatedAt: true,
      snapshot: true,
      owner: { select: { username: true } },
    },
  });
  if (!share) return NOT_FOUND;
  const isOwner = share.ownerId === userId;
  if (!isOwner) {
    if (!(await pairAllowed(share.ownerId, userId))) return NOT_FOUND;
    await prisma.n8nFlowShareView.create({ data: { shareId: share.id, viewerId: userId, via } });
  }
  return {
    value: {
      id: share.id,
      title: share.title,
      ownerUsername: share.owner.username,
      level: share.level,
      sharedAt: share.updatedAt.toISOString(),
      isOwner,
      projection: share.snapshot as unknown as SharedFlowProjection,
    },
  };
}
