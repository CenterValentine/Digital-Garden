import "server-only";

/**
 * True byte sizes for files the garden generates (.dgnote, .csv, .webloc, HTML, code).
 *
 * Found by the read-first spike (2026-12-03): until macOS applies the item returned by a
 * download, it treats the item's reported `documentSize` as the file's real length. A
 * placeholder size makes a reader that sizes its read from the file (plutil, many editors)
 * see a TRUNCATED document on first open — and once Finder can save, that's data loss. So
 * the feed reports the exact size of the bytes the download route will serve.
 *
 * Sizes come from the SAME renderers the download uses (lib/domain/sync/render.ts), so the
 * private-content seam stays the single path a note's text takes out of the garden. Each is
 * cached in Redis per item and content version: a note is rendered for its size once per
 * change, not on every poll.
 */

import type { JSONContent } from "@tiptap/core";
import { exportDatabaseCsv } from "@/lib/domain/data/server/export";
import { syncKeyPrefix, syncRedis } from "./change-counter";
import { weblocBody } from "./feed-logic";
import { renderNoteForFinder } from "./render";

const SIZE_TTL_SECONDS = 30 * 24 * 60 * 60;
const MEASURE_CONCURRENCY = 4;

export interface SizeRequest {
  id: string;
  ownerId: string;
  contentType: string;
  contentVersion: string;
  tiptapJson?: unknown;
  html?: string | null;
  code?: string | null;
  url?: string | null;
}

const key = (id: string, version: string) => `${syncKeyPrefix()}:size:${id}:${version}`;

async function measure(req: SizeRequest): Promise<number | null> {
  switch (req.contentType) {
    case "note":
      return req.tiptapJson ? Buffer.byteLength(renderNoteForFinder(req.tiptapJson as JSONContent), "utf8") : null;
    case "external":
      return req.url ? Buffer.byteLength(weblocBody(req.url), "utf8") : null;
    case "html":
      return req.html !== undefined && req.html !== null ? Buffer.byteLength(req.html, "utf8") : null;
    case "code":
      return req.code !== undefined && req.code !== null ? Buffer.byteLength(req.code, "utf8") : null;
    case "data": {
      const csv = await exportDatabaseCsv(req.id, req.ownerId, req.ownerId);
      return csv ? Buffer.byteLength(csv.csv, "utf8") : null;
    }
    default:
      return null;
  }
}

/** id → exact byte size, for every request it could size. Cache misses are rendered. */
export async function generatedSizes(requests: SizeRequest[]): Promise<Map<string, number>> {
  const sizes = new Map<string, number>();
  if (requests.length === 0) return sizes;
  const redis = syncRedis();
  const keys = requests.map((r) => key(r.id, r.contentVersion));

  let cached: Array<string | null> = requests.map(() => null);
  if (redis) {
    try {
      cached = await redis.mget(...keys);
    } catch {
      // Cache unavailable: render everything.
    }
  }

  const fresh: Array<[string, number]> = [];
  const misses: number[] = [];
  for (const [i, req] of requests.entries()) {
    const hit = cached[i];
    if (hit !== null && hit !== undefined && /^\d+$/.test(hit)) sizes.set(req.id, Number(hit));
    else misses.push(i);
  }

  // A few at once: a database's CSV export waits on Postgres, so overlapping them pays even
  // though rendering a note is CPU work. The caller keeps each call small (FEED_CHUNK_SIZE),
  // so the cache write below lands often.
  let next = 0;
  const worker = async () => {
    while (next < misses.length) {
      const i = misses[next++];
      const size = await measure(requests[i]);
      if (size === null) continue;
      sizes.set(requests[i].id, size);
      fresh.push([keys[i], size]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MEASURE_CONCURRENCY, misses.length) }, worker));

  if (redis && fresh.length > 0) {
    try {
      const pipeline = redis.pipeline();
      for (const [k, size] of fresh) pipeline.set(k, String(size), "EX", SIZE_TTL_SECONDS);
      await pipeline.exec();
    } catch {
      // Best effort.
    }
  }
  return sizes;
}
