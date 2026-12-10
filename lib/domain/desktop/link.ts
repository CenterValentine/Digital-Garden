/**
 * "Link this Mac" — the desktop app's browser sign-in (DESKTOP-APP-PLAN §Auth, D6).
 *
 * Passkeys can't complete inside Electron (M0), so the desktop app signs in
 * through the default browser, the native-app pattern of RFC 8252:
 *
 *   1. The app opens /desktop/link?challenge&state&port&device in the browser.
 *   2. The signed-in owner confirms. POST /api/auth/desktop/link mints a
 *      single-use code bound to the PKCE challenge, and the page sends the
 *      browser to the app's loopback listener: http://127.0.0.1:<port>/callback.
 *   3. The app POSTs code + verifier to /api/auth/desktop/exchange and receives
 *      a web session (for its window) and a `garden:sync` token (for Finder).
 *
 * WHY LOOPBACK, NOT A CUSTOM SCHEME (RFC 8252 §7.3 over §7.1)
 * macOS delivers a private-use scheme only to an app whose Info.plist declares
 * it, which the dev Electron binary does not. Loopback works the same in dev and
 * packaged builds, and the browser tab can say "you're signed in".
 *
 * WHY THE SERVER BUILDS THE REDIRECT
 * The client supplies only a PORT. The redirect target is always
 * http://127.0.0.1:<port>/callback, so no request can aim the code anywhere off
 * this machine. A local process that grabbed the port still can't use the code:
 * redeeming it needs the PKCE verifier, which never leaves the app.
 *
 * Pure rules only (no Prisma, no Redis). Pinned by `pnpm desktop:link:check`.
 */

import { createHash, timingSafeEqual } from "node:crypto";

/** Codes live five minutes, like the MCP authorization codes. */
export const DESKTOP_LINK_CODE_TTL_SECONDS = 300;
export const DESKTOP_LINK_CODE_PREFIX = "dglink_";
export const DESKTOP_LINK_PATH = "/desktop/link";
export const DESKTOP_CALLBACK_PATH = "/callback";

const CODE_PATTERN = /^dglink_[0-9a-f]{64}$/;
/** base64url(SHA-256(verifier)), unpadded: always 43 characters. */
const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636 §4.1: 43–128 unreserved characters. */
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9\-._~]{43,128}$/;
const STATE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const MAX_DEVICE_NAME = 60;
const DEFAULT_DEVICE_NAME = "this Mac";

export interface DesktopLinkRequest {
  challenge: string;
  state: string;
  port: number;
  /** Display only (consent text, token name). Never trusted for anything else. */
  deviceName: string;
}

export interface DesktopLinkRequestParse {
  ok: boolean;
  request?: DesktopLinkRequest;
  reason?: string;
}

function firstString(value: unknown): string | undefined {
  if (Array.isArray(value)) return typeof value[0] === "string" ? value[0] : undefined;
  return typeof value === "string" ? value : undefined;
}

/** A device name safe to show and store: no control characters, bounded. */
export function sanitizeDeviceName(raw: unknown): string {
  const text = firstString(raw)
    ?.replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_DEVICE_NAME);
  return text && text.length > 0 ? text : DEFAULT_DEVICE_NAME;
}

/** Validate the app's request, from the page's query string or the POST body. */
export function parseDesktopLinkRequest(raw: Record<string, unknown>): DesktopLinkRequestParse {
  const challenge = firstString(raw.challenge);
  const state = firstString(raw.state);
  const portText = firstString(raw.port) ?? (typeof raw.port === "number" ? String(raw.port) : undefined);

  if (!challenge || !PKCE_CHALLENGE_PATTERN.test(challenge)) {
    return { ok: false, reason: "The app sent an invalid PKCE challenge." };
  }
  if (!state || !STATE_PATTERN.test(state)) {
    return { ok: false, reason: "The app sent an invalid state value." };
  }
  if (!portText || !/^\d{4,5}$/.test(portText)) {
    return { ok: false, reason: "The app sent an invalid callback port." };
  }
  const port = Number(portText);
  // Unprivileged ports only: the app's listener binds an ephemeral port.
  if (port < 1024 || port > 65535) {
    return { ok: false, reason: "The app sent an invalid callback port." };
  }
  return {
    ok: true,
    request: { challenge, state, port, deviceName: sanitizeDeviceName(raw.device) },
  };
}

/** Where the browser goes after the owner confirms. Always this machine's loopback. */
export function loopbackCallbackUrl(port: number, code: string, state: string): string {
  const url = new URL(`http://127.0.0.1:${port}${DESKTOP_CALLBACK_PATH}`);
  url.searchParams.set("code", code);
  url.searchParams.set("state", state);
  return url.toString();
}

export function isDesktopLinkCode(value: unknown): value is string {
  return typeof value === "string" && CODE_PATTERN.test(value);
}

export function isPkceVerifier(value: unknown): value is string {
  return typeof value === "string" && PKCE_VERIFIER_PATTERN.test(value);
}

/** Codes are stored by hash, so a Redis dump can't be replayed. */
export function hashDesktopLinkCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** RFC 7636 S256: BASE64URL(SHA256(ASCII(verifier))). */
export function pkceChallengeFor(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** Constant-time check that `verifier` produced `challenge`. */
export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!isPkceVerifier(verifier) || !PKCE_CHALLENGE_PATTERN.test(challenge)) return false;
  const expected = Buffer.from(pkceChallengeFor(verifier));
  const actual = Buffer.from(challenge);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** What the Finder (File Provider) token is allowed to do. */
export interface DesktopDeviceGrant {
  /** Shown in Settings → MCP, where the owner revokes it. */
  name: string;
  capabilities: string[];
  /** Empty = the whole garden (lib/domain/sync/feed.ts, mcp/jurisdiction.ts). */
  rootIds: string[];
  expiresAt: Date | null;
}

/**
 * The token a linked Mac receives for Finder sync.
 *
 * TODO(owner): decide this device token's reach and lifetime. See the plan's
 * D6 and the PR notes. Defaults below keep M1 working:
 *   - capabilities: `garden:sync` (Finder read-write sync). `garden:read` is
 *     always added by the capability parser. Add nothing broader unless the
 *     desktop app itself will call MCP tools with this token.
 *   - rootIds: [] = the whole garden, which is what "My Garden" in Finder shows.
 *   - expiresAt: never. It's revocable in Settings → MCP like any token. A finite
 *     lifetime means Finder sync silently stops on that day unless the app
 *     re-links in time.
 */
export function desktopDeviceGrant(deviceName: string): DesktopDeviceGrant {
  return {
    name: `Digital Garden for Mac — ${sanitizeDeviceName(deviceName)}`.slice(0, 120),
    capabilities: ["garden:sync"],
    rootIds: [],
    expiresAt: null,
  };
}
