/**
 * Webhook signature checks (LIVE-DEMOS-PLAN §15.6, V15): hand-written in
 * `node:crypto`, about ten lines each, pinned by `pnpm demos:vendors:check`
 * against each vendor's documented scheme.
 *
 * Rules for every verifier: the RAW body (never re-serialised JSON), constant-
 * time comparison, the vendor's own timestamp window, then an event id for
 * dedupe. Verify before anything reads the payload.
 *
 * No Prisma, no fetch — the gate imports this directly.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { HookVerifier } from "./outbound";

export interface VerifyInput {
  verifier: HookVerifier;
  secret: string;
  rawBody: string;
  headers: Headers;
  /** hubspot-v3 signs the URL HubSpot called: DG's public URL, not `request.url` behind the proxy. */
  publicUrl: string;
  method: string;
  /** shared-header: which header carries the secret. */
  header?: string | null;
  now?: number;
}

export interface VerifyResult {
  ok: boolean;
  reason?: string;
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function hmac(algorithm: "sha256" | "sha1", secret: string, data: string, encoding: "hex" | "base64"): string {
  return createHmac(algorithm, secret).update(data, "utf8").digest(encoding);
}

/** `t=…,v1=…,v1=…` (Stripe, Calendly). */
function parseTimestamped(header: string | null): { t: number; v1: string[] } | null {
  if (!header) return null;
  let t = NaN;
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const [k, ...rest] = part.trim().split("=");
    const v = rest.join("=");
    if (k === "t") t = Number(v);
    else if (k === "v1") v1.push(v);
  }
  return Number.isFinite(t) && v1.length ? { t, v1 } : null;
}

export const VERIFIER_WINDOWS_SECONDS: Record<string, number> = { stripe: 300, calendly: 180, zendesk: 300, "hubspot-v3": 300 };

export function verifyWebhook(input: VerifyInput): VerifyResult {
  const now = input.now ?? Date.now();
  const h = (name: string) => input.headers.get(name);
  switch (input.verifier) {
    case "stripe":
    case "calendly": {
      const parsed = parseTimestamped(h(input.verifier === "stripe" ? "stripe-signature" : "calendly-webhook-signature"));
      if (!parsed) return { ok: false, reason: "missing signature" };
      if (Math.abs(now / 1000 - parsed.t) > VERIFIER_WINDOWS_SECONDS[input.verifier]) return { ok: false, reason: "timestamp outside the window" };
      const expected = hmac("sha256", input.secret, `${parsed.t}.${input.rawBody}`, "hex");
      return parsed.v1.some((sig) => safeEqual(sig, expected)) ? { ok: true } : { ok: false, reason: "signature mismatch" };
    }
    case "zendesk": {
      const sig = h("x-zendesk-webhook-signature");
      const ts = h("x-zendesk-webhook-signature-timestamp");
      if (!sig || !ts) return { ok: false, reason: "missing signature" };
      const when = Date.parse(ts);
      if (!Number.isFinite(when) || Math.abs(now - when) / 1000 > VERIFIER_WINDOWS_SECONDS.zendesk) return { ok: false, reason: "timestamp outside the window" };
      return safeEqual(sig, hmac("sha256", input.secret, ts + input.rawBody, "base64")) ? { ok: true } : { ok: false, reason: "signature mismatch" };
    }
    case "hubspot-v3": {
      const sig = h("x-hubspot-signature-v3");
      const ts = h("x-hubspot-request-timestamp");
      if (!sig || !ts) return { ok: false, reason: "missing signature" };
      if (!Number.isFinite(Number(ts)) || Math.abs(now - Number(ts)) / 1000 > VERIFIER_WINDOWS_SECONDS["hubspot-v3"]) return { ok: false, reason: "timestamp outside the window" };
      const expected = hmac("sha256", input.secret, `${input.method.toUpperCase()}${input.publicUrl}${input.rawBody}${ts}`, "base64");
      return safeEqual(sig, expected) ? { ok: true } : { ok: false, reason: "signature mismatch" };
    }
    case "intercom-sha1": {
      // No timestamp in Intercom's scheme: the event-id dedupe is the replay guard.
      const sig = h("x-hub-signature");
      if (!sig?.startsWith("sha1=")) return { ok: false, reason: "missing signature" };
      return safeEqual(sig.slice(5), hmac("sha1", input.secret, input.rawBody, "hex")) ? { ok: true } : { ok: false, reason: "signature mismatch" };
    }
    case "shared-header": {
      // The weakest check, offered only where the sender can't sign (Salesforce Flow callouts, n8n, Segment).
      const value = input.header ? h(input.header) : null;
      if (!value) return { ok: false, reason: "missing secret header" };
      return safeEqual(value, input.secret) ? { ok: true } : { ok: false, reason: "secret mismatch" };
    }
    default:
      return { ok: false, reason: "unknown verifier" };
  }
}

/** The vendor's event id, for dedupe (unique per demo). Falls back to a hash of the raw body. */
export function webhookEventId(verifier: HookVerifier, rawBody: string, headers: Headers, json: unknown): string {
  const o = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  if ((verifier === "stripe" || verifier === "intercom-sha1") && typeof o?.id === "string") return o.id.slice(0, 100);
  if (verifier === "hubspot-v3" && Array.isArray(json)) {
    const ids = json.map((e) => (e && typeof e === "object" ? (e as Record<string, unknown>).eventId : null)).filter((v) => v !== null && v !== undefined);
    if (ids.length) return `hs:${ids.join(",")}`.slice(0, 100);
  }
  const invocation = headers.get("x-zendesk-webhook-invocation-id");
  if (verifier === "zendesk" && invocation) return invocation.slice(0, 100);
  return `sha256:${createHash("sha256").update(rawBody).digest("hex").slice(0, 40)}`;
}

/** Test helper and docs: the header a vendor would send for this body (the gate signs fixtures with it). */
export function signForTest(verifier: HookVerifier, secret: string, rawBody: string, opts: { t?: number; method?: string; publicUrl?: string; header?: string } = {}): Record<string, string> {
  const t = opts.t ?? Math.floor(Date.now() / 1000);
  switch (verifier) {
    case "stripe":
      return { "stripe-signature": `t=${t},v1=${hmac("sha256", secret, `${t}.${rawBody}`, "hex")}` };
    case "calendly":
      return { "calendly-webhook-signature": `t=${t},v1=${hmac("sha256", secret, `${t}.${rawBody}`, "hex")}` };
    case "zendesk": {
      const ts = new Date(t * 1000).toISOString();
      return { "x-zendesk-webhook-signature": hmac("sha256", secret, ts + rawBody, "base64"), "x-zendesk-webhook-signature-timestamp": ts };
    }
    case "hubspot-v3": {
      const ms = String(t * 1000);
      return { "x-hubspot-signature-v3": hmac("sha256", secret, `${(opts.method ?? "POST").toUpperCase()}${opts.publicUrl ?? ""}${rawBody}${ms}`, "base64"), "x-hubspot-request-timestamp": ms };
    }
    case "intercom-sha1":
      return { "x-hub-signature": `sha1=${hmac("sha1", secret, rawBody, "hex")}` };
    case "shared-header":
      return { [opts.header ?? "x-demo-secret"]: secret };
    default:
      return {};
  }
}
