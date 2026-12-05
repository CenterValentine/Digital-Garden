/**
 * Single-use storage for "Link this Mac" codes (lib/domain/desktop/link.ts).
 *
 * Redis when configured, via the same unref'd client as the Finder sync cache,
 * so an idle serverless function isn't held open. A code is stored by its hash
 * with a 5-minute TTL and redeemed with GETDEL, so it works exactly once even
 * if two exchanges race.
 *
 * Without Redis (local dev): an in-process map, which is correct for one
 * `next dev` process. Production refuses instead, because Vercel's instances
 * don't share memory, so a code minted on one instance would be unredeemable
 * on another and the link would fail at random.
 *
 * Keys sit under the database-identity prefix the sync cache uses, so a code
 * minted against one database (a preview) can't be redeemed against another
 * (production) when they share a Redis.
 */

import { syncKeyPrefix, syncRedis } from "@/lib/domain/sync/change-counter";
import { DESKTOP_LINK_CODE_TTL_SECONDS, hashDesktopLinkCode } from "./link";

export interface PendingDesktopLink {
  userId: string;
  challenge: string;
  deviceName: string;
}

export class DesktopLinkUnavailableError extends Error {
  constructor() {
    super("Desktop linking needs Redis (REDIS_URL or dg_REDIS_URL) in production.");
    this.name = "DesktopLinkUnavailableError";
  }
}

const memory = new Map<string, { link: PendingDesktopLink; expiresAtMs: number }>();

const keyFor = (code: string) => `${syncKeyPrefix()}:dlink:${hashDesktopLinkCode(code)}`;

function requireBackend(): ReturnType<typeof syncRedis> {
  const redis = syncRedis();
  if (!redis && process.env.NODE_ENV === "production") throw new DesktopLinkUnavailableError();
  return redis;
}

export async function storeDesktopLinkCode(code: string, link: PendingDesktopLink): Promise<void> {
  const redis = requireBackend();
  if (redis) {
    await redis.set(keyFor(code), JSON.stringify(link), "EX", DESKTOP_LINK_CODE_TTL_SECONDS);
    return;
  }
  memory.set(keyFor(code), { link, expiresAtMs: Date.now() + DESKTOP_LINK_CODE_TTL_SECONDS * 1000 });
}

/** Redeem a code: returns its link once, then never again. Null when unknown or expired. */
export async function takeDesktopLinkCode(code: string): Promise<PendingDesktopLink | null> {
  const redis = requireBackend();
  const key = keyFor(code);
  if (redis) {
    const raw = await redis.getdel(key);
    return raw ? parsePending(raw) : null;
  }
  const entry = memory.get(key);
  memory.delete(key);
  if (!entry || entry.expiresAtMs <= Date.now()) return null;
  return entry.link;
}

function parsePending(raw: string): PendingDesktopLink | null {
  try {
    const value = JSON.parse(raw) as Partial<PendingDesktopLink>;
    if (
      typeof value.userId === "string" &&
      typeof value.challenge === "string" &&
      typeof value.deviceName === "string"
    ) {
      return { userId: value.userId, challenge: value.challenge, deviceName: value.deviceName };
    }
  } catch {
    // Fall through: a malformed entry redeems nothing.
  }
  return null;
}
