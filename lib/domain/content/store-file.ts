import "server-only";

/**
 * Store bytes as a new file in the garden — the one path every server-side uploader takes.
 *
 * Extracted from the MCP `garden_upload_file` tool (2026-12-04) so Finder's create
 * (FILE-PROVIDER-SYNC-API D10) stores files exactly the same way: a server-computed
 * checksum, the user's storage provider, best-effort text extraction for search, a fresh
 * slug, and a sibling slot claimed under the order lock.
 */

import crypto from "crypto";
import { prisma } from "@/lib/database/client";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { ORDER_TRANSACTION, claimSiblingSlot } from "@/lib/domain/content/sibling-slot";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";

export interface StoreFileInput {
  userId: string;
  parentId: string | null;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}

export interface StoredFile {
  id: string;
  bytes: number;
  extractedChars: number;
}

export async function storeNewFile(input: StoreFileInput): Promise<StoredFile> {
  const { userId, parentId, fileName, mimeType, buffer } = input;
  const checksum = crypto.createHash("sha256").update(buffer).digest("hex");
  const fileExtension = fileName.includes(".") ? fileName.split(".").pop() || "" : "";
  const storageKey = `uploads/${userId}/${Date.now()}-${crypto.randomBytes(8).toString("hex")}${fileExtension ? `.${fileExtension}` : ""}`;
  const storage = await getUserStorageProvider(userId);
  await storage.uploadFile(storageKey, buffer, mimeType);

  let searchText = "";
  try {
    const { DocumentExtractor } = await import("@/lib/infrastructure/media/document-extractor");
    searchText = await new DocumentExtractor(storage, false).extractText(storageKey, mimeType);
  } catch {
    // extraction is best-effort
  }

  const slug = await generateUniqueSlug(fileName, userId);
  const created = await prisma.$transaction(async (tx) => {
    const displayOrder = await claimSiblingSlot(tx, { ownerId: userId, parentId, placement: "bottom" });
    return tx.contentNode.create({
      data: {
        ownerId: userId,
        title: fileName,
        slug,
        contentType: "file",
        parentId,
        displayOrder,
        filePayload: {
          create: {
            fileName,
            fileExtension,
            mimeType,
            fileSize: BigInt(buffer.length),
            checksum,
            storageProvider: "r2",
            storageKey,
            searchText,
            uploadStatus: "ready",
            uploadedAt: new Date(),
            isProcessed: false,
            processingStatus: "none",
          },
        },
      },
      select: { id: true },
    });
  }, ORDER_TRANSACTION);
  return { id: created.id, bytes: buffer.length, extractedChars: searchText.length };
}
