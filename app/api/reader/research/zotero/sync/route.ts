/**
 * POST /api/reader/research/zotero/sync — one bounded step of the one-way
 * Zotero sync (lib/domain/research/server/zotero.ts). `done: false` means
 * "call again": a large library syncs over several calls.
 */

import { readerRoute } from "@/lib/domain/reader/server/route";
import { syncZotero } from "@/lib/domain/research/server/zotero";

export const maxDuration = 300;

export const POST = readerRoute("/api/reader/research/zotero/sync", async ({ ownerId }) => syncZotero(ownerId));
