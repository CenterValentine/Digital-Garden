import "server-only";

/**
 * Large files from Finder: a presigned upload in two steps (FILE-PROVIDER-SYNC-API D8/D10).
 *
 * A Vercel function takes at most 4.5 MB, and a file's bytes shouldn't pass through one
 * anyway. So:
 *   1. begin — the server checks where the file is going (exactly the rules of an inline
 *      create or save), picks a fresh storage key and answers with a presigned PUT URL plus
 *      a SIGNED TOKEN describing the pending upload. Nothing is written to the database: a
 *      Mac that never finishes leaves an orphaned object, not a half-made node.
 *   2. the Mac PUTs straight to storage;
 *   3. complete — the server verifies the token, that the object exists with the declared
 *      size, computes the checksum ITSELF (never trusting the client's), and only then makes
 *      the node — or saves over the file, with the same keep-both rule as an inline save.
 */

import crypto from "crypto";
import { prisma } from "@/lib/database/client";
import { canHoldContent } from "@/lib/domain/content/containers";
import { titleProblem } from "@/lib/domain/content/rename-content";
import { newStorageKey, recordStoredFile } from "@/lib/domain/content/store-file";
import { overwriteFileNodeFromStorage } from "@/lib/features/content/overwrite-file";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import { isFinderHousekeeping } from "./create";
import type { FeedScope } from "./feed";
import { isUuid, versionOf } from "./feed-logic";
import { answer, inScope, storedParent, type WriteOutcome } from "./writes";
import { isSyncFloorName } from "@/extensions/live-demos/lib/sync-rules";
import { demoSyncContext, demoSyncDecision } from "@/extensions/live-demos/server/sync-gate";

const TOKEN_TTL_MS = 60 * 60 * 1000;
/** A generous ceiling; the presigned PUT is the real limit. */
export const PRESIGNED_UPLOAD_MAX_BYTES = 5 * 1024 * 1024 * 1024;

interface PendingUpload {
  u: string; // user
  k: string; // storage key
  op: "create" | "save";
  p?: string | null; // create: stored parent
  i?: string; // save: content id
  b?: string | null; // save: base version
  n: string; // file name
  m: string; // mime type
  s: number; // declared size
  x: number; // expires (ms)
}

function signingKey(): Buffer {
  const secret = process.env.STORAGE_ENCRYPTION_KEY;
  if (!secret) throw new Error("STORAGE_ENCRYPTION_KEY is required to sign uploads");
  return crypto.createHash("sha256").update(`sync-upload:${secret}`).digest();
}

function sign(pending: PendingUpload): string {
  const body = Buffer.from(JSON.stringify(pending)).toString("base64url");
  const mac = crypto.createHmac("sha256", signingKey()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function verify(token: string): PendingUpload | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = crypto.createHmac("sha256", signingKey()).update(body).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as PendingUpload;
  } catch {
    return null;
  }
}

export interface BeginUploadRequest {
  op: "create" | "save";
  /** create: Finder parent id; save: the file's id. */
  target: string;
  /** create: the Finder name. */
  name?: string;
  baseVersion?: string | null;
  size: number;
  mimeType?: string;
}

export interface BeginUploadOutcome {
  error?: { code: "BAD_REQUEST" | "NOT_FOUND"; message: string; status: 400 | 404 };
  upload?: { url: string; method: string; headers: Record<string, string>; token: string };
}

const bad = (message: string): BeginUploadOutcome => ({ error: { code: "BAD_REQUEST", message, status: 400 } });

export async function beginUpload(scope: FeedScope, request: BeginUploadRequest): Promise<BeginUploadOutcome> {
  if (!Number.isFinite(request.size) || request.size <= 0 || request.size > PRESIGNED_UPLOAD_MAX_BYTES) return bad("size out of range");
  const mimeType = request.mimeType || "application/octet-stream";
  let pending: PendingUpload;

  if (request.op === "create") {
    const name = (request.name ?? "").normalize("NFC").replace(/:/g, "/");
    if (isFinderHousekeeping(request.name ?? "") || isSyncFloorName(request.name ?? "")) return bad("excluded");
    if (/\.dgnote$/i.test(name)) return bad("a .dgnote this large can't be a note");
    const problem = titleProblem(name);
    if (problem) return bad(problem);
    const parentId = storedParent(scope, request.target);
    if (parentId === undefined) return bad("Not a place content can be stored");
    if (parentId !== null) {
      const parent = await prisma.contentNode.findFirst({ where: { id: parentId, ownerId: scope.ownerId, deletedAt: null }, select: { contentType: true } });
      if (!parent || !(await inScope(scope, parentId))) return { error: { code: "NOT_FOUND", message: "Destination not found", status: 404 } };
      if (!canHoldContent({ contentType: parent.contentType })) return bad("That item can't hold content");
      // Inside a Live Demo, its .dgignore and limits apply to large files too.
      const demo = await demoSyncContext(parentId);
      if (demo) {
        const decision = await demoSyncDecision(demo, name, false, new Uint8Array(0), request.size);
        if (decision.excluded) return bad("excluded");
      }
    }
    pending = { u: scope.ownerId, k: newStorageKey(scope.ownerId, name), op: "create", p: parentId, n: name, m: mimeType, s: request.size, x: Date.now() + TOKEN_TTL_MS };
  } else {
    if (!isUuid(request.target)) return bad("Not a content id");
    const node = await prisma.contentNode.findFirst({
      where: { id: request.target, ownerId: scope.ownerId, deletedAt: null, contentType: "file" },
      select: { id: true, filePayload: { select: { fileName: true } } },
    });
    if (!node?.filePayload || !(await inScope(scope, node.id))) return { error: { code: "NOT_FOUND", message: "File not found", status: 404 } };
    pending = {
      u: scope.ownerId, k: newStorageKey(scope.ownerId, node.filePayload.fileName), op: "save", i: node.id,
      b: request.baseVersion ?? null, n: node.filePayload.fileName, m: mimeType, s: request.size, x: Date.now() + TOKEN_TTL_MS,
    };
  }

  const storage = await getUserStorageProvider(scope.ownerId);
  const presigned = await storage.generateUploadUrl(pending.k, mimeType, TOKEN_TTL_MS / 1000);
  return { upload: { url: presigned.url, method: presigned.method, headers: presigned.headers ?? {}, token: sign(pending) } };
}

async function sha256Of(stream: ReadableStream): Promise<{ checksum: string; size: number }> {
  const hash = crypto.createHash("sha256");
  let size = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer);
    size += chunk.byteLength;
    hash.update(chunk);
  }
  return { checksum: hash.digest("hex"), size };
}

export async function completeUpload(scope: FeedScope, token: string): Promise<WriteOutcome & { refetch?: boolean; conflictCopyId?: string }> {
  const pending = verify(token);
  if (!pending || pending.u !== scope.ownerId) return { error: { code: "FORBIDDEN", message: "Not your upload", status: 403 } };
  if (pending.x < Date.now()) return { error: { code: "BAD_REQUEST", message: "upload expired", status: 400 } };

  const storage = await getUserStorageProvider(scope.ownerId);
  const found = await storage.verifyFileExists(pending.k);
  if (!found.exists) return { error: { code: "BAD_REQUEST", message: "nothing was uploaded", status: 400 } };
  // The checksum is the server's own: it reads the object, it doesn't take the Mac's word.
  const { checksum, size } = await sha256Of(await storage.getFileStream(pending.k));
  if (size !== pending.s) return { error: { code: "BAD_REQUEST", message: `uploaded ${size} bytes, declared ${pending.s}`, status: 400 } };

  if (pending.op === "create") {
    const stored = await recordStoredFile({ userId: scope.ownerId, parentId: pending.p ?? null, fileName: pending.n, mimeType: pending.m, storageKey: pending.k, size, checksum });
    return answer(scope, stored.id, [stored.id, pending.p ?? null]);
  }

  const node = await prisma.contentNode.findFirst({
    where: { id: pending.i, ownerId: scope.ownerId, deletedAt: null },
    select: { id: true, parentId: true, title: true, filePayload: { select: { updatedAt: true } } },
  });
  if (!node?.filePayload) return { error: { code: "NOT_FOUND", message: "File not found", status: 404 } };
  if (pending.b !== versionOf(node.filePayload.updatedAt)) {
    // Changed underneath since this Mac's copy: keep both (owner decision 2026-12-03).
    const dot = pending.n.lastIndexOf(".");
    const copyName = dot > 0 ? `${pending.n.slice(0, dot)} (conflict from this Mac)${pending.n.slice(dot)}` : `${pending.n} (conflict from this Mac)`;
    const copy = await recordStoredFile({ userId: scope.ownerId, parentId: node.parentId, fileName: copyName, mimeType: pending.m, storageKey: pending.k, size, checksum });
    const outcome = await answer(scope, node.id, [node.id, node.parentId, copy.id]);
    return { ...outcome, refetch: true, conflictCopyId: copy.id };
  }
  const result = await overwriteFileNodeFromStorage(scope.ownerId, node.id, { storageKey: pending.k, size, checksum, fileName: pending.n, mimeType: pending.m, keepTitle: true });
  if (result.error) return { error: { code: "BAD_REQUEST", message: result.error, status: 400 } };
  const outcome = await answer(scope, node.id, [node.id]);
  return { ...outcome, refetch: false };
}
