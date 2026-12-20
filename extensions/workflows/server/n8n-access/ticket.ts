/**
 * The entry ticket the n8n gate Worker accepts (plan §0, D2/D5).
 *
 * A compact JWS (ES256) the garden signs for ONE signed-in member, valid 60 s,
 * for ONE n8n origin, used once (the Worker records each `jti` in a Durable
 * Object). The Worker carries only the garden's PUBLIC signing key, so it can
 * check tickets but never mint them.
 *
 * Managed members' tickets also carry `cred`: their n8n email + password as a
 * compact JWE encrypted to the Worker's ECDH-ES public key. Only the Worker can
 * open it; it signs into n8n with it and forgets it. The owner's ticket has no
 * `cred` (they sign into n8n themselves).
 *
 * Env (made by `pnpm n8n:gate:keys`, never pasted anywhere):
 *   N8N_TICKET_SIGNING_KEY   private ES256 JWK (JSON), garden only
 *   N8N_TICKET_KID           its key id, also in the JWKS route and the Worker
 *   N8N_WORKER_ENC_PUBLIC_KEY  the Worker's public ECDH-ES P-256 JWK (JSON)
 */
import { randomUUID } from "crypto";

import { CompactEncrypt, CompactSign, importJWK, type JWK } from "jose";

import { isN8nHost } from "./hosts";

export const TICKET_ISSUER = "thinketh-garden";
export const TICKET_TTL_SEC = 60;
const SIGN_ALG = "ES256";
const ENC_ALG = "ECDH-ES";
const ENC_ENC = "A256GCM";

export interface N8nTicketInput {
  userId: string;
  role: string;
  /** `https://n8n.<garden apex>`: the only origin that will accept it. */
  n8nOrigin: string;
  /** Path inside n8n to land on after entry (`/workflow/<id>`). */
  next: string;
  /** Managed members only. */
  cred?: { email: string; password: string };
}

export interface N8nTicketClaims {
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

function readJwkEnv(name: string): JWK {
  const raw = process.env[name]?.trim();
  if (!raw) throw new Error(`${name} is not set`);
  try {
    return JSON.parse(raw) as JWK;
  } catch {
    throw new Error(`${name} is not a JSON JWK`);
  }
}

/** Only relative n8n paths: no scheme, no `//host`, no backslashes, no control chars. */
export function safeN8nNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/home/workflows";
  if (/[\\\u0000-\u001f]/.test(next)) return "/home/workflows";
  if (next.startsWith("/__dg/")) return "/home/workflows";
  return next.slice(0, 512);
}

export async function issueN8nTicket(input: N8nTicketInput): Promise<string> {
  const url = new URL(input.n8nOrigin);
  if (url.protocol !== "https:" || !isN8nHost(url.host) || url.origin !== input.n8nOrigin) {
    throw new Error("n8n ticket: audience must be https://n8n.<garden domain>");
  }

  let cred: string | undefined;
  if (input.cred) {
    const encKey = await importJWK(readJwkEnv("N8N_WORKER_ENC_PUBLIC_KEY"), ENC_ALG);
    cred = await new CompactEncrypt(
      new TextEncoder().encode(JSON.stringify({ email: input.cred.email, password: input.cred.password }))
    )
      .setProtectedHeader({ alg: ENC_ALG, enc: ENC_ENC })
      .encrypt(encKey);
  }

  const now = Math.floor(Date.now() / 1000);
  const claims: N8nTicketClaims = {
    iss: TICKET_ISSUER,
    sub: input.userId,
    aud: input.n8nOrigin,
    iat: now,
    exp: now + TICKET_TTL_SEC,
    jti: randomUUID(),
    role: input.role,
    next: safeN8nNext(input.next),
    ...(cred ? { cred } : {}),
  };

  const kid = process.env.N8N_TICKET_KID?.trim();
  if (!kid) throw new Error("N8N_TICKET_KID is not set");
  const signingKey = await importJWK(readJwkEnv("N8N_TICKET_SIGNING_KEY"), SIGN_ALG);
  return new CompactSign(new TextEncoder().encode(JSON.stringify(claims)))
    .setProtectedHeader({ alg: SIGN_ALG, kid, typ: "dg-n8n-ticket+jwt" })
    .sign(signingKey);
}

/** The public half of the signing key, for the JWKS route. Never the private `d`. */
export function n8nTicketPublicJwks(): { keys: JWK[] } {
  const raw = process.env.N8N_TICKET_SIGNING_KEY?.trim();
  const kid = process.env.N8N_TICKET_KID?.trim();
  if (!raw || !kid) return { keys: [] };
  const { kty, crv, x, y } = JSON.parse(raw) as JWK;
  return { keys: [{ kty, crv, x, y, kid, alg: SIGN_ALG, use: "sig" }] };
}
