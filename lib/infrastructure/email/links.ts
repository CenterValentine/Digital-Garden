/**
 * Absolute links for email bodies, and HMAC-signed unsubscribe tokens.
 *
 * Email is often sent with no request in hand (after(), cron jobs), so the
 * base URL comes from the environment: APP_BASE_URL overrides, else Vercel's
 * VERCEL_PROJECT_PRODUCTION_URL (follows the project's primary domain, so the
 * move to thinketh.is needs no change here), else the local dev server.
 */

import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

export function appBaseUrl(): string {
  const explicit = process.env.APP_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (production) return `https://${production.replace(/\/+$/, "")}`;
  return "http://localhost:3015";
}

export function appUrl(path: string): string {
  return `${appBaseUrl()}${path.startsWith("/") ? path : `/${path}`}`;
}

// ── Unsubscribe tokens ──────────────────────────────────────────────────────
// Stateless: "<base64url payload>.<base64url hmac>". The key is derived from
// STORAGE_ENCRYPTION_KEY (already required) under a fixed label, so no new
// secret is needed and the derived key is useless for anything else.

export interface UnsubscribeTarget {
  /** "user" turns off one notification kind for a user; "address" suppresses an address (non-users). */
  scope: "user" | "address";
  /** userId for scope "user", the email address for scope "address". */
  subject: string;
  /** Notification kind for scope "user"; "invite" for scope "address". */
  kind: string;
}

function signingKey(): Buffer {
  const root = process.env.STORAGE_ENCRYPTION_KEY;
  if (!root) throw new Error("STORAGE_ENCRYPTION_KEY is required to sign email links");
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(root, "utf8"), Buffer.alloc(0), "dg-email-unsubscribe-v1", 32),
  );
}

function mac(payload: string): string {
  return createHmac("sha256", signingKey()).update(payload).digest("base64url");
}

export function signUnsubscribe(target: UnsubscribeTarget): string {
  const payload = Buffer.from(JSON.stringify([target.scope, target.subject, target.kind])).toString("base64url");
  return `${payload}.${mac(payload)}`;
}

export function verifyUnsubscribe(token: string): UnsubscribeTarget | null {
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(mac(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 3) return null;
    const [scope, subject, kind] = parsed as unknown[];
    if ((scope !== "user" && scope !== "address") || typeof subject !== "string" || typeof kind !== "string") {
      return null;
    }
    return { scope, subject, kind };
  } catch {
    return null;
  }
}

export function unsubscribeUrl(target: UnsubscribeTarget): string {
  return appUrl(`/api/email/unsubscribe?t=${encodeURIComponent(signUnsubscribe(target))}`);
}
