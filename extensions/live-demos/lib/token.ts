/**
 * Draft-preview tokens. The token becomes a DNS label
 * (`draft-<token>.<origin>`), so it is lowercase base32: 26 characters carry
 * 128 random bits. It must match `DRAFT_TOKEN_PATTERN` in ./host.ts.
 *
 * Pure (node:crypto only). Pinned by `pnpm demos:host:check`.
 */

import { randomBytes } from "node:crypto";

/** 128 random bits in 26 lowercase base32 characters (a DNS-safe label). */
export function newDraftToken(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  const bytes = randomBytes(17);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < 26) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out.slice(0, 26);
}
