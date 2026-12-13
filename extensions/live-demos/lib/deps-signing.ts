/**
 * Signed trust-list entries (LIVE-DEMOS-PLAN §16.4, D42). Each entry the
 * admin setting holds is HMAC-SHA256-signed under DEMO_DEPS_SIGNING_KEY,
 * which lives in Vercel env and never in the database. So a database-only
 * compromise can't add trust: an entry that fails the check is ignored, and
 * the whole list fails closed to the code seed (denials still count —
 * honouring an extra denial can only take trust away).
 *
 * Pure apart from node:crypto. Pinned by `pnpm demos:deps:check`.
 */

import crypto from "node:crypto";
import { canonicalEntry, type DepEntry } from "./deps";

/** The key must be long enough to be a real secret. */
export function usableSigningKey(key: string | undefined): key is string {
  return typeof key === "string" && key.length >= 32;
}

export function signEntry(entry: DepEntry, key: string): string {
  return crypto.createHmac("sha256", key).update(canonicalEntry(entry)).digest("base64url");
}

export function entrySignatureValid(entry: DepEntry, key: string): boolean {
  if (typeof entry.sig !== "string" || !entry.sig) return false;
  const expected = Buffer.from(signEntry(entry, key), "utf8");
  const given = Buffer.from(entry.sig, "utf8");
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/** Flat on purpose (`strict: false`). */
export interface VerifiedList {
  /** What enforcement may use. */
  entries: DepEntry[];
  /** Entries whose signature didn't check (or no usable key). */
  rejected: DepEntry[];
  /** True when any entry failed: approvals are all dropped, denials kept. */
  failedClosed: boolean;
  /** No usable DEMO_DEPS_SIGNING_KEY: only the seed (and denials) apply. */
  keyMissing: boolean;
}

function wellFormed(value: unknown): value is DepEntry {
  if (!value || typeof value !== "object") return false;
  const e = value as DepEntry;
  return typeof e.name === "string" && (e.kind === "allow" || e.kind === "deny") && (e.source === "owner" || e.source === "auto") && typeof e.at === "string" && typeof e.by === "string";
}

/**
 * Check every entry. One bad signature fails the whole list closed: approvals
 * are dropped (someone wrote the database), denials stay.
 */
export function verifyEntries(raw: unknown, key: string | undefined): VerifiedList {
  const all = Array.isArray(raw) ? raw.filter(wellFormed) : [];
  const malformed = Array.isArray(raw) ? raw.length - all.length : 0;
  const denials = all.filter((e) => e.kind === "deny");
  if (!usableSigningKey(key)) {
    return { entries: denials, rejected: all.filter((e) => e.kind === "allow"), failedClosed: all.some((e) => e.kind === "allow"), keyMissing: true };
  }
  const rejected = all.filter((e) => !entrySignatureValid(e, key));
  if (rejected.length || malformed) return { entries: denials, rejected, failedClosed: true, keyMissing: false };
  return { entries: all, rejected: [], failedClosed: false, keyMissing: false };
}
