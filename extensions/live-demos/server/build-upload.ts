import "server-only";

/**
 * Publishing a BUILD from the desktop (plan §14.2, L2c): `garden publish-demo
 * <id> ./dist` → the helper (`garden-fp --publish-demo`) → here.
 *
 * Shaped like Finder's large-file uploads (lib/domain/sync/uploads.ts), since
 * a build's bytes must not pass through a 4.5 MB function:
 *   1. begin — the helper lists the files (path, size, sha256). The server
 *      checks them, picks a release id, and answers a presigned PUT per file
 *      (straight to the release's own keys) plus a SIGNED TOKEN that pins the
 *      file list by hash. Nothing is written to the database.
 *   2. the helper PUTs each file;
 *   3. complete — the helper sends the token and the same list. The server
 *      checks the list matches the token, that every object is in storage at
 *      the declared size, reads text files back for the secret scan, runs the
 *      publish preflight, and only then writes the release and makes it live.
 * A build that never completes leaves orphaned objects, never a half release.
 */

import crypto from "node:crypto";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import { demoMimeType } from "../lib/mime";
import { MAX_DEMO_TEXT_ITEM_BYTES } from "../lib/sync-rules";
import { buildListHash, type BuildFileClaim } from "../lib/build-claims";
import { commitBuildRelease, releaseFileKey, type BuildFile, type DemoRecord, type PublishOutcome } from "./service";

const TOKEN_TTL_MS = 60 * 60 * 1000;
const TEXT_EXTENSIONS = /\.(?:html?|css|m?js|cjs|json|svg|xml|txt|map|webmanifest|md)$/i;

interface PendingBuild {
  u: string; // user
  d: string; // demo
  r: string; // release id
  h: string; // sha256 of the canonical file list
  b: "user" | "ai"; // who publishes (the garden CLI says "ai" when an AI agent runs it)
  x: number; // expires (ms)
}

function signingKey(): Buffer {
  const secret = process.env.STORAGE_ENCRYPTION_KEY;
  if (!secret) throw new Error("STORAGE_ENCRYPTION_KEY is required to sign build uploads");
  return crypto.createHash("sha256").update(`demo-build:${secret}`).digest();
}

function sign(pending: PendingBuild): string {
  const body = Buffer.from(JSON.stringify(pending)).toString("base64url");
  return `${body}.${crypto.createHmac("sha256", signingKey()).update(body).digest("base64url")}`;
}

function verify(token: string): PendingBuild | null {
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = crypto.createHmac("sha256", signingKey()).update(body).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as PendingBuild;
  } catch {
    return null;
  }
}

export interface BuildUploadPlan {
  token: string;
  releaseId: string;
  uploads: Array<{ path: string; url: string; method: string; headers: Record<string, string> }>;
}

export async function beginBuildUpload(demo: DemoRecord, files: BuildFileClaim[], publishedBy: "user" | "ai"): Promise<BuildUploadPlan> {
  const releaseId = crypto.randomUUID();
  const storage = await getUserStorageProvider(demo.ownerId);
  const uploads: BuildUploadPlan["uploads"] = [];
  for (const file of files) {
    const presigned = await storage.generateUploadUrl(
      releaseFileKey(demo.contentId, releaseId, file.path),
      demoMimeType(file.path, null),
      TOKEN_TTL_MS / 1000,
    );
    uploads.push({ path: file.path, url: presigned.url, method: presigned.method, headers: presigned.headers ?? {} });
  }
  const token = sign({ u: demo.ownerId, d: demo.contentId, r: releaseId, h: buildListHash(files), b: publishedBy, x: Date.now() + TOKEN_TTL_MS });
  return { token, releaseId, uploads };
}

async function readAll(stream: ReadableStream): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export interface BuildCompleteResult {
  error?: { status: number; code: string; message: string };
  outcome?: PublishOutcome;
}

export async function completeBuildUpload(demo: DemoRecord, token: string, files: BuildFileClaim[], request?: Request): Promise<BuildCompleteResult> {
  const pending = verify(token);
  if (!pending || pending.u !== demo.ownerId || pending.d !== demo.contentId) {
    return { error: { status: 400, code: "BAD_TOKEN", message: "That upload token isn't for this demo." } };
  }
  if (pending.x < Date.now()) return { error: { status: 410, code: "EXPIRED", message: "The upload took longer than an hour; publish again." } };
  if (buildListHash(files) !== pending.h) {
    return { error: { status: 400, code: "LIST_CHANGED", message: "The file list differs from the one the upload began with." } };
  }

  const storage = await getUserStorageProvider(demo.ownerId);
  const built: BuildFile[] = [];
  const missing: string[] = [];
  for (const file of files) {
    const key = releaseFileKey(demo.contentId, pending.r, file.path);
    const found = await storage.verifyFileExists(key);
    if (!found.exists || (found.size !== undefined && found.size !== file.size)) {
      missing.push(file.path);
      continue;
    }
    const entry: BuildFile = { path: file.path, size: file.size, sha256: file.sha256 };
    // Text is read back (never trusted from the client) for the secret scan, and re-hashed.
    if (TEXT_EXTENSIONS.test(file.path) && file.size <= MAX_DEMO_TEXT_ITEM_BYTES) {
      const bytes = await readAll(await storage.getFileStream(key));
      entry.sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
      entry.text = bytes.toString("utf8");
    }
    built.push(entry);
  }
  if (missing.length) {
    return {
      error: {
        status: 409,
        code: "INCOMPLETE",
        message: `${missing.length} file(s) didn't arrive: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}`,
      },
    };
  }
  return { outcome: await commitBuildRelease(demo, pending.r, built, pending.b === "ai" ? "ai" : "user", request) };
}
