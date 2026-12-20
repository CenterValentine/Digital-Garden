/**
 * Pure rules of the n8n gate Worker: no Cloudflare types, so the garden's
 * `pnpm n8n:gate:check` imports and tests this file directly.
 *
 * The apex list MUST match extensions/workflows/server/n8n-access/hosts.ts
 * (the gate check compares them).
 */

export const GARDEN_APEXES = ["thinketh.is", "davidvalentine.org"] as const;

export const GATE_COOKIE = "__Host-dg_gate";
export const REENTER_COOKIE = "__Host-dg_re";
export const GATE_TTL_SEC = 8 * 3600;

export type Access =
  /** The Worker's own endpoints. */
  | "dg"
  /** Reached by outside services with no garden session (webhooks, forms, OAuth return). */
  | "public"
  /** Only the garden's servers (X-DG-Gate). */
  | "garden"
  /** The garden's servers, or a browser with a gate cookie whose role allows it. */
  | "gated";

export interface PathRule {
  access: Access;
  /** For "gated": browser access only for the owner (members are managed by the garden). */
  ownerOnly?: boolean;
  /** For "gated": also allowed with the garden header (server-side account calls). */
  gardenToo?: boolean;
  /** For "gated": members may read but not change it (their email is the garden's login key). */
  ownerOnlyWrites?: boolean;
}

const PUBLIC_PREFIXES = [
  "/webhook/",
  "/webhook-test/",
  "/webhook-waiting/",
  "/form/",
  "/form-test/",
  "/form-waiting/",
];

export function classifyPath(pathname: string): PathRule {
  const p = pathname.replace(/\/{2,}/g, "/");
  if (p.startsWith("/__dg/")) return { access: "dg" };
  if (PUBLIC_PREFIXES.some((prefix) => p.startsWith(prefix))) return { access: "public" };
  if (p === "/rest/oauth2-credential/callback" || p === "/rest/oauth1-credential/callback") {
    return { access: "public" };
  }
  if (p === "/healthz" || p === "/healthz/readiness") return { access: "public" };
  if (p === "/api/v1" || p.startsWith("/api/v1/")) return { access: "garden" };
  // Invites are accepted by the garden for members; nobody needs them in a browser.
  if (/^\/rest\/invitations\/[^/]+\/accept$/.test(p)) return { access: "garden" };
  // A member holding a key, a password of their own, or 2FA would break the
  // garden's management of their account: owner-only in a browser.
  if (p === "/rest/api-keys" || p.startsWith("/rest/api-keys/")) {
    return { access: "gated", ownerOnly: true, gardenToo: true };
  }
  if (p === "/rest/me/password") return { access: "gated", ownerOnly: true, gardenToo: true };
  if (p.startsWith("/rest/mfa")) return { access: "gated", ownerOnly: true };
  if (p === "/rest/forgot-password" || p === "/rest/resolve-password-token" || p === "/rest/change-password") {
    return { access: "gated", ownerOnly: true };
  }
  if (p === "/rest/login") return { access: "gated", gardenToo: true };
  if (p === "/rest/me") return { access: "gated", ownerOnlyWrites: true };
  return { access: "gated" };
}

export function apexOfN8nHost(host: string): string | null {
  const h = host.toLowerCase().replace(/:\d+$/, "");
  for (const apex of GARDEN_APEXES) {
    if (h === `n8n.${apex}`) return apex;
  }
  return null;
}

/** frame-ancestors for every garden domain (both always work). */
export function frameAncestors(): string {
  return GARDEN_APEXES.flatMap((a) => [`https://${a}`, `https://*.${a}`]).join(" ");
}

/** Merge our frame-ancestors into n8n's CSP (replacing any of its own). */
export function withFrameAncestors(csp: string | null): string {
  const directive = `frame-ancestors ${frameAncestors()}`;
  if (!csp) return directive;
  const kept = csp
    .split(";")
    .map((d) => d.trim())
    .filter((d) => d && !/^frame-ancestors\b/i.test(d));
  return [...kept, directive].join("; ");
}

// ── Gate cookie ─────────────────────────────────────────────────────────────

export interface GateClaims {
  /** Garden user id. */
  sub: string;
  role: string;
  /** Managed member's n8n email (lowercased); empty for the owner. */
  em: string;
  exp: number;
}

export function isManaged(claims: GateClaims): boolean {
  return claims.role !== "owner";
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signGateCookie(claims: GateClaims, secret: string): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify(claims)));
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(body))
  );
  return `${body}.${b64url(mac)}`;
}

export async function verifyGateCookie(
  value: string | null | undefined,
  secret: string,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<GateClaims | null> {
  if (!value || !secret) return null;
  const [body, mac, extra] = value.split(".");
  if (!body || !mac || extra !== undefined) return null;
  try {
    const ok = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromB64url(mac),
      new TextEncoder().encode(body)
    );
    if (!ok) return null;
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(body))) as GateClaims;
    if (typeof claims.sub !== "string" || typeof claims.role !== "string") return null;
    if (typeof claims.exp !== "number" || claims.exp <= nowSec) return null;
    return claims;
  } catch {
    return null;
  }
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** The Cookie header n8n should see: our own cookies removed. */
export function stripGateCookies(header: string | null): string | null {
  if (!header) return null;
  const kept = header
    .split(";")
    .map((p) => p.trim())
    .filter((p) => p && !p.startsWith(`${GATE_COOKIE}=`) && !p.startsWith(`${REENTER_COOKIE}=`));
  return kept.length ? kept.join("; ") : null;
}

/** Constant-time string compare for the garden header. */
export function safeEqual(a: string | null, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// ── Tickets ─────────────────────────────────────────────────────────────────

export interface TicketClaims {
  iss: string;
  sub: string;
  aud: string;
  iat: number;
  exp: number;
  jti: string;
  role: string;
  next: string;
  cred?: string;
}

const ROLES = new Set(["member", "admin", "owner"]);
const SKEW_SEC = 5;

/** Claim checks after the signature verified. Returns a reason, or null if valid. */
export function ticketProblem(claims: TicketClaims, origin: string, nowSec: number): string | null {
  if (claims.iss !== "thinketh-garden") return "issuer";
  if (claims.aud !== origin) return "audience";
  if (typeof claims.exp !== "number" || claims.exp + SKEW_SEC < nowSec) return "expired";
  if (typeof claims.iat !== "number" || claims.iat - SKEW_SEC > nowSec) return "not yet valid";
  if (claims.exp - claims.iat > 120) return "lifetime";
  if (typeof claims.jti !== "string" || claims.jti.length < 16) return "jti";
  if (typeof claims.sub !== "string" || !claims.sub) return "subject";
  if (!ROLES.has(claims.role)) return "role";
  if (claims.role !== "owner" && !claims.cred) return "credential";
  return null;
}

/** n8n paths only (mirrors the garden's safeN8nNext). */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/home/workflows";
  if (/[\\\u0000-\u001f]/.test(next) || next.startsWith("/__dg/")) return "/home/workflows";
  return next.slice(0, 512);
}

export function validBrowserId(id: unknown): id is string {
  return typeof id === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(id);
}

// ── People filter (members must not see each other) ────────────────────────

type Json = unknown;

function userMatches(u: Json, email: string): boolean {
  return !!u && typeof u === "object" && String((u as { email?: unknown }).email ?? "").toLowerCase() === email;
}

function projectMatches(p: Json, email: string): boolean {
  if (!p || typeof p !== "object") return false;
  const proj = p as { type?: unknown; name?: unknown };
  // Personal projects are named "First Last <email>"; team projects need a paid plan.
  if (proj.type !== "personal") return false;
  return String(proj.name ?? "").toLowerCase().includes(`<${email}>`);
}

function filterList(value: Json, keep: (item: Json) => boolean): Json {
  if (Array.isArray(value)) return value.filter(keep);
  if (value && typeof value === "object") {
    const obj = value as Record<string, Json>;
    if (Array.isArray(obj.items)) {
      const items = obj.items.filter(keep);
      return { ...obj, items, ...(typeof obj.count === "number" ? { count: items.length } : {}) };
    }
  }
  return value;
}

/**
 * Rewrites the n8n responses that list other people, for a managed member.
 * Returns null when the path is not one we filter.
 */
export function filterPeopleResponse(pathname: string, body: Json, email: string): Json | null {
  const wrap = (fn: (inner: Json) => Json): Json => {
    if (body && typeof body === "object" && !Array.isArray(body) && "data" in body) {
      return { ...(body as Record<string, Json>), data: fn((body as { data: Json }).data) };
    }
    return fn(body);
  };
  if (pathname === "/rest/users") return wrap((d) => filterList(d, (u) => userMatches(u, email)));
  if (pathname === "/rest/projects") return wrap((d) => filterList(d, (p) => projectMatches(p, email)));
  if (pathname === "/rest/projects/count") {
    return wrap((d) =>
      d && typeof d === "object" && !Array.isArray(d)
        ? { ...(d as Record<string, Json>), personal: 1, team: 0 }
        : d
    );
  }
  return null;
}

export const FILTERED_PATHS = ["/rest/users", "/rest/projects", "/rest/projects/count"];
