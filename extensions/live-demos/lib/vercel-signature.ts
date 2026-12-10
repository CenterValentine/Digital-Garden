/**
 * Webhook signatures from Vercel (Spend Management, §14.6 layer 5). Pure, so
 * `pnpm demos:tools:check` pins it.
 */

import crypto from "node:crypto";

/** Vercel signs webhook bodies with HMAC-SHA1 (hex) in `x-vercel-signature`. */
export function verifyVercelSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature || !secret) return false;
  const expected = crypto.createHmac("sha1", secret).update(rawBody).digest("hex");
  const given = Buffer.from(signature, "utf8");
  const wanted = Buffer.from(expected, "utf8");
  return given.length === wanted.length && crypto.timingSafeEqual(given, wanted);
}
