/**
 * The file list a desktop build upload claims (plan §14.2, L2c), checked
 * before anything is signed or stored. Pure, so `pnpm demos:tools:check` pins
 * it; server/build-upload.ts does the signing and storage.
 */

import { createHash } from "node:crypto";
import { parseDemoPath } from "./site-files";
import { MAX_DEMO_FILE_BYTES, MAX_DEMO_SITE_BYTES } from "./preflight";
import { MAX_DEMO_SYNC_FILES } from "./sync-rules";

export interface BuildFileClaim {
  path: string;
  size: number;
  sha256: string;
}

/** Order-independent hash of the file list the token pins. */
export function buildListHash(files: BuildFileClaim[]): string {
  const canonical = [...files]
    .map((f) => `${f.path}\u0000${f.size}\u0000${f.sha256.toLowerCase()}`)
    .sort()
    .join("\n");
  return createHash("sha256").update(canonical).digest("hex");
}

/** Validate a claimed file list. Returns the normalized list, or why not. */
export function checkBuildClaims(raw: unknown): { files?: BuildFileClaim[]; error?: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: "files must be a non-empty list" };
  if (raw.length > MAX_DEMO_SYNC_FILES) return { error: `a build may hold at most ${MAX_DEMO_SYNC_FILES} files` };
  const files: BuildFileClaim[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const item of raw) {
    const f = item as Partial<BuildFileClaim>;
    const parsed = parseDemoPath(String(f?.path ?? ""));
    if (parsed.error || !parsed.path) return { error: `${String(f?.path)}: ${parsed.error ?? "invalid path"}` };
    if (seen.has(parsed.path)) return { error: `${parsed.path} is listed twice` };
    seen.add(parsed.path);
    if (typeof f.size !== "number" || !Number.isInteger(f.size) || f.size < 0) return { error: `${parsed.path}: size must be a whole number of bytes` };
    if (f.size > MAX_DEMO_FILE_BYTES) return { error: `${parsed.path} is larger than 25 MB` };
    if (typeof f.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(f.sha256)) return { error: `${parsed.path}: sha256 must be 64 hex characters` };
    total += f.size;
    files.push({ path: parsed.path, size: f.size, sha256: f.sha256.toLowerCase() });
  }
  if (total > MAX_DEMO_SITE_BYTES) return { error: "the build is larger than 200 MB" };
  if (!seen.has("index.html")) return { error: "the build has no index.html at its top level — is this the build's output folder (dist/)?" };
  return { files };
}
