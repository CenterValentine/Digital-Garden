import "server-only";

/**
 * What a Mac downloaded, kept so its later save can be merged three ways (note-merge.ts).
 *
 * A `.dgnote` save says "I started from version V". If the note is still at V, the current
 * rendering is the base and nothing needs remembering. If it moved on, the merge needs the
 * rendering AT V — which no longer exists anywhere unless it was kept when it was served.
 * So every note download stores its body here, per note and version, for 30 days (the same
 * horizon as the size cache). A miss only costs the merge its third side: the save then
 * keeps both copies rather than guessing (owner decision 2026-12-03).
 */

import { syncKeyPrefix, syncRedis } from "./change-counter";

const BASE_TTL_SECONDS = 30 * 24 * 60 * 60;
/** Notes larger than this aren't cached; a concurrent edit to one keeps both instead. */
const BASE_MAX_BYTES = 2 * 1024 * 1024;

const key = (id: string, version: string) => `${syncKeyPrefix()}:base:${id}:${version}`;

export async function rememberNoteBase(id: string, version: string, markdown: string): Promise<void> {
  if (Buffer.byteLength(markdown, "utf8") > BASE_MAX_BYTES) return;
  const redis = syncRedis();
  if (!redis) return;
  try {
    await redis.set(key(id, version), markdown, "EX", BASE_TTL_SECONDS);
  } catch {
    // Best effort.
  }
}

export async function recallNoteBase(id: string, version: string): Promise<string | null> {
  const redis = syncRedis();
  if (!redis) return null;
  try {
    return await redis.get(key(id, version));
  } catch {
    return null;
  }
}
