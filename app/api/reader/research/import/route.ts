/**
 * POST /api/reader/research/import { text, fileName?, parentId? } — a BibTeX,
 * RIS or CSL-JSON file becomes a folder of Works (lib/domain/research/server/import.ts).
 * The client reads the file and sends its text; nothing is stored but the Works.
 */

import { z } from "zod";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { importCitationFile } from "@/lib/domain/research/server/import";

const body = z.object({
  text: z.string().min(1).max(5 * 1024 * 1024),
  fileName: z.string().max(255).optional(),
  parentId: z.string().uuid().nullable().optional(),
});

export const maxDuration = 300;

export const POST = readerRoute("/api/reader/research/import", async ({ ownerId, request }) => {
  const input = body.parse(await request.json());
  return importCitationFile({ ownerId, text: input.text, fileName: input.fileName, parentId: input.parentId });
});
