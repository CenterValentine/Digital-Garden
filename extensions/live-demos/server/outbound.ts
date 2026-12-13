/**
 * The gateway's outbound runners (LIVE-DEMOS-PLAN L4, §15): email, workflow
 * and vendor actions. Each one is called by `serveGatewayRequest` AFTER the
 * shared checks (demo servable, action in the release, not switched off, body
 * size, visitor limit), and owns the checks particular to its kind.
 *
 * Secrets: a vendor key is read here (`readDemoSecret`), sent in ONE header to
 * the profile's fixed origin, and never written to a log, a response or an
 * event. Vendor error text is scrubbed before it is logged.
 */

import { logger } from "@/lib/core/logger";
import { consumeRateLimit } from "@/lib/infrastructure/rate-limiting/service";
import { sendEmail, readEmailConfig } from "@/lib/infrastructure/email";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { prisma } from "@/lib/database/client";
import type { GatewayOutcome, ResolvedAction } from "../lib/actions";
import {
  EMAIL_LIMITS,
  emailRecipients,
  fillBodyTemplate,
  fillTemplate,
  fillVendorPath,
  formEncode,
  pickResponse,
  scrubSecret,
  validateInputs,
} from "../lib/outbound";
import { liveKeyVendor, VENDOR_LIMITS, VENDOR_PROFILES, type VendorId } from "../lib/vendors";
import type { DemoSettings } from "../lib/demo-settings";
import { probeEnvEntry, readDemoSecret } from "./env";
import { pinAllowed } from "./vendor-probe";
import { demoOwnsWorkflow } from "./actions";

export interface OutboundDemo {
  contentId: string;
  ownerId: string;
  slug: string;
  draft: boolean;
  settings: DemoSettings;
}

export interface RunResult {
  status: number;
  body: unknown;
  outcome: GatewayOutcome;
  reason?: string;
  latencyMs?: number;
  /** A vendor record this call created (V9): logged for the owner's list and bulk delete. */
  record?: { vendor: VendorId; accountId: string; createPath: string; id: string };
}

const VENDOR_SWITCH: Record<VendorId, "liveDemos.vendor.stripe" | "liveDemos.vendor.hubspot" | "liveDemos.vendor.intercom"> = {
  stripe: "liveDemos.vendor.stripe",
  hubspot: "liveDemos.vendor.hubspot",
  intercom: "liveDemos.vendor.intercom",
};

/** A per-day cap; true = over. Day windows are UTC days (the limiter floors to the window). */
async function overDaily(key: string, limit: number): Promise<boolean> {
  const result = await consumeRateLimit({ key, limit, windowSeconds: 86_400, quiet: true });
  return !result.ok;
}

function invalid(errors: string[]): RunResult {
  return { status: 400, body: { error: errors.join(" "), errors }, outcome: "denied", reason: "invalid input" };
}

// ── email ──────────────────────────────────────────────────────────────────

export async function runEmail(demo: OutboundDemo, action: ResolvedAction, body: unknown, visitorId: string): Promise<RunResult> {
  if (!action.email) return { status: 409, body: { error: "This email action has no settings." }, outcome: "error", reason: "email missing" };
  if (!(await getPlatformSetting("liveDemos.emailActions"))) {
    return { status: 503, body: { error: "Email from demos is switched off right now." }, outcome: "denied", reason: "email switched off" };
  }
  const { values, errors } = validateInputs(action.input ?? [], body);
  if (errors.length) return invalid(errors);
  const recipients = emailRecipients(action.email, values);
  if (recipients.error) return { status: 400, body: { error: recipients.error }, outcome: "denied", reason: "recipient outside allowDomains" };
  if (recipients.to.length === 0) return { status: 409, body: { error: "This email action has no recipients." }, outcome: "error", reason: "no recipients" };
  const cap = action.dailyCap ?? EMAIL_LIMITS.perDemoPerDayDefault;
  if (await overDaily(`demo-email-day:${demo.contentId}`, cap)) {
    return { status: 429, body: { error: "This demo has sent its email for today." }, outcome: "limited", reason: "email daily cap" };
  }

  const subject = fillTemplate(action.email.subject, values).replace(/[\r\n]+/g, " ").slice(0, 200) || `${demo.slug}: form submission`;
  const fromAddress = (() => {
    const configured = readEmailConfig().from;
    if (!configured) return undefined;
    const address = /<([^>]+)>/.exec(configured)?.[1] ?? configured;
    return action.email.fromName ? `${action.email.fromName} <${address}>` : undefined;
  })();
  const replyTo = action.email.replyTo ? String(values[action.email.replyTo] ?? "") || undefined : undefined;
  const paragraphs = Object.entries(values).map(([k, v]) => `${k}: ${String(v)}`);
  const started = Date.now();
  const outcomes = await Promise.all(
    recipients.to.map((to, i) =>
      sendEmail({
        to,
        subject,
        category: "demo",
        kind: `demo.${action.alias}`,
        triggeredByUserId: demo.ownerId,
        from: fromAddress,
        replyTo,
        // A double submit inside the same minute sends once.
        idempotencyKey: `demo:${demo.contentId}:${action.alias}:${visitorId}:${i}:${Math.floor(Date.now() / 60_000)}:${hashValues(values)}`,
        content: {
          preview: subject,
          heading: subject,
          paragraphs: paragraphs.length ? paragraphs : ["(no fields)"],
          footnote: `Sent by the Live Demo "${demo.slug}"${demo.draft ? " (draft)" : ""}.`,
        },
      }),
    ),
  );
  const latencyMs = Date.now() - started;
  const failed = outcomes.filter((o) => o.status === "failed");
  if (failed.length === outcomes.length) {
    return { status: 502, body: { error: "The email couldn't be sent." }, outcome: "error", reason: `email failed: ${failed[0]?.reason ?? "unknown"}`.slice(0, 255), latencyMs };
  }
  const skipped = outcomes.filter((o) => o.status === "skipped");
  return {
    status: 200,
    body: { ok: true, sent: outcomes.length - failed.length - skipped.length },
    outcome: "ok",
    reason: skipped.length ? `skipped ${skipped.length}: ${skipped[0]?.reason ?? ""}`.slice(0, 255) : undefined,
    latencyMs,
  };
}

function hashValues(values: Record<string, unknown>): string {
  let h = 0;
  const text = JSON.stringify(values);
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

// ── workflow ───────────────────────────────────────────────────────────────

export async function runWorkflow(demo: OutboundDemo, action: ResolvedAction, body: unknown, visitorId: string): Promise<RunResult> {
  if (!action.workflowId) return { status: 409, body: { error: "This action's workflow is gone." }, outcome: "error", reason: "workflow missing" };
  const { values, errors } = validateInputs(action.input ?? [], body);
  if (errors.length) return invalid(errors);
  // The fence, on every call: a workflow moved out of the demo stops running.
  if (!(await demoOwnsWorkflow(demo, action.workflowId))) {
    return { status: 403, body: { error: "This action's workflow isn't inside the demo any more." }, outcome: "denied", reason: "workflow outside the demo" };
  }
  const started = Date.now();
  // Loaded on use: the workflows module pulls in the editor schema, which every other gateway call can skip.
  const { dispatchWorkflowFromContent, isDispatchFailure } = await import("@/extensions/workflows/server/dispatch");
  const result = await dispatchWorkflowFromContent(demo.ownerId, action.workflowId, {
    source: "live-demo",
    demo: demo.slug,
    action: action.alias,
    visitor: visitorId,
    draft: demo.draft,
    input: values,
  });
  const latencyMs = Date.now() - started;
  if (isDispatchFailure(result)) {
    const status = result.code === "WORKFLOW_DISABLED" ? 409 : result.code === "ENGINE_ERROR" ? 502 : 400;
    return { status, body: { error: result.code === "WORKFLOW_DISABLED" ? "This workflow is switched off." : "The workflow couldn't start." }, outcome: "error", reason: `${result.code}: ${result.message}`.slice(0, 255), latencyMs };
  }
  return { status: 202, body: { ok: true, run: result.run.id }, outcome: "ok", latencyMs };
}

// ── vendor ─────────────────────────────────────────────────────────────────

/** The body, read up to `max` bytes. Past it: null (the caller answers 502, nothing is relayed). */
async function readCapped(res: Response, max: number): Promise<string | null> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

export async function runVendor(demo: OutboundDemo, action: ResolvedAction, body: unknown): Promise<RunResult> {
  const call = action.vendor;
  if (!call) return { status: 409, body: { error: "This vendor action has no settings." }, outcome: "error", reason: "vendor missing" };
  const profile = VENDOR_PROFILES[call.profile];
  if (!(await getPlatformSetting(VENDOR_SWITCH[call.profile]))) {
    return { status: 503, body: { error: `${profile.label} calls from demos are switched off right now.` }, outcome: "denied", reason: `${call.profile} switched off` };
  }
  const { values, errors } = validateInputs(action.input ?? [], body);
  if (errors.length) return invalid(errors);

  const secret = await readDemoSecret(demo, call.secret);
  if (!secret.value || !secret.envId) {
    return { status: 409, body: { error: `This action's key (${call.secret}) isn't set. The demo's owner adds it in the demo's .env.` }, outcome: "error", reason: `secret: ${secret.error ?? "missing"}`.slice(0, 255) };
  }
  // §15.8 layer 1 again, at call time: a live key that slipped in is never sent.
  if (liveKeyVendor(secret.value)) return { status: 403, body: { error: "This demo's key is a live key; demos use test keys only." }, outcome: "denied", reason: "live key" };

  // Layer 2: the account behind the key, pinned and re-checked daily.
  let pin = secret.pin && secret.pin.vendor === call.profile ? secret.pin : undefined;
  if (!pin || Date.now() - Date.parse(pin.checkedAt) > VENDOR_LIMITS.pinMaxAgeMs) {
    const probed = await probeEnvEntry(demo.ownerId, secret.envId, call.secret, call.profile);
    if (!probed.pin) return { status: 502, body: { error: `${profile.label} couldn't confirm which account this key belongs to.` }, outcome: "error", reason: `probe: ${probed.error ?? "failed"}`.slice(0, 255) };
    pin = probed.pin;
  }
  const allowed = await pinAllowed(demo.ownerId, pin);
  if (!allowed.ok) return { status: 403, body: { error: `This demo's ${profile.label} key can't be used: ${allowed.reason}.` }, outcome: "denied", reason: `account: ${allowed.reason}`.slice(0, 255) };

  // Layer 3: caps per action per day and per vendor account per day (every demo together).
  if (await overDaily(`demo-vendor-day:${demo.contentId}:${action.alias}`, action.dailyCap ?? VENDOR_LIMITS.perDemoPerDayDefault)) {
    return { status: 429, body: { error: "This demo has reached today's limit for this action." }, outcome: "limited", reason: "vendor daily cap" };
  }
  if (await overDaily(`demo-vendor-acct:${call.profile}:${pin.accountId}`, VENDOR_LIMITS.perAccountPerDay)) {
    return { status: 429, body: { error: `Today's ${profile.label} limit for this account is used up.` }, outcome: "limited", reason: "account daily cap" };
  }

  const filled = fillVendorPath(call.path, values);
  if (!filled.path) return invalid([filled.error ?? "Bad path value."]);
  const url = new URL(`${profile.baseUrl}${filled.path}`);
  // Never trust the filled path: after URL parsing it must be EXACTLY the path that was filled
  // (no dot-segment climbed out of it), on the profile's origin, under an allowed prefix.
  if (url.origin !== new URL(profile.baseUrl).origin || url.pathname !== filled.path || !profile.pathPrefixes.some((p) => url.pathname.startsWith(p)) || profile.deniedPaths.some((re) => re.test(url.pathname))) {
    return { status: 403, body: { error: "That path isn't allowed." }, outcome: "denied", reason: "path outside profile" };
  }
  for (const [k, v] of Object.entries(call.query)) {
    const value = fillTemplate(v, values);
    if (value) url.searchParams.set(k, value);
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${secret.value}`, Accept: "application/json", ...(profile.extraHeaders ?? {}) };
  let payload: string | undefined;
  if (call.method !== "GET" && call.body !== null && call.body !== undefined) {
    let filledBody = fillBodyTemplate(call.body, values);
    // V9: Stripe creates carry the demo's tag, so the owner can find and delete them in bulk.
    if (profile.recordTag && call.method === "POST" && filledBody && typeof filledBody === "object" && !Array.isArray(filledBody)) {
      const meta = ((filledBody as Record<string, unknown>)[profile.recordTag.bodyKey] as Record<string, unknown> | undefined) ?? {};
      filledBody = { ...(filledBody as Record<string, unknown>), [profile.recordTag.bodyKey]: { ...meta, dg_demo: demo.slug } };
    }
    if (profile.bodyEncoding === "form") {
      payload = formEncode(filledBody).toString();
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    } else {
      payload = JSON.stringify(filledBody);
      headers["Content-Type"] = "application/json";
    }
    if (Buffer.byteLength(payload, "utf8") > VENDOR_LIMITS.requestMaxBytes) return { status: 413, body: { error: "The request is too large." }, outcome: "denied", reason: "vendor request too large" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VENDOR_LIMITS.timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(url, { method: call.method, headers, body: payload, redirect: "manual", signal: controller.signal });
    const latencyMs = Date.now() - started;
    if (res.status >= 300 && res.status < 400) {
      return { status: 502, body: { error: `${profile.label} answered with a redirect, which demos don't follow.` }, outcome: "error", reason: `redirect ${res.status}`, latencyMs };
    }
    const text = await readCapped(res, VENDOR_LIMITS.responseMaxBytes);
    if (text === null) return { status: 502, body: { error: `${profile.label}'s answer was too large.` }, outcome: "error", reason: "vendor response too large", latencyMs };
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      // The vendor's message helps a pitch (a validation error); the rest of its body never leaves.
      const message = typeof (json as { error?: { message?: unknown }; message?: unknown })?.error?.message === "string"
        ? String((json as { error: { message: string } }).error.message)
        : typeof (json as { message?: unknown })?.message === "string"
          ? String((json as { message: string }).message)
          : "";
      const scrubbed = scrubSecret(message, secret.value);
      return {
        status: res.status === 429 ? 429 : res.status >= 500 ? 502 : 400,
        body: { error: scrubbed || `${profile.label} refused the request (${res.status}).`, vendorStatus: res.status },
        outcome: res.status >= 500 ? "error" : "denied",
        reason: `${call.profile} ${res.status}: ${scrubbed}`.slice(0, 255),
        latencyMs,
      };
    }
    const createdId = call.method === "POST" && typeof (json as { id?: unknown })?.id === "string" ? String((json as { id: string }).id) : typeof (json as { id?: unknown })?.id === "number" ? String((json as { id: number }).id) : null;
    return {
      status: 200,
      body: pickResponse(json, call.response),
      outcome: "ok",
      latencyMs,
      record: createdId ? { vendor: call.profile, accountId: pin.accountId, createPath: call.path, id: createdId.slice(0, 120) } : undefined,
    };
  } catch (error) {
    const latencyMs = Date.now() - started;
    const timedOut = controller.signal.aborted;
    logger.warn({ layer: "external", event: "live-demos:vendor_failed", summary: `${call.profile} call failed`, attrs: { timedOut } });
    return {
      status: timedOut ? 504 : 502,
      body: { error: timedOut ? `${profile.label} didn't answer in time.` : `${profile.label} couldn't be reached.` },
      outcome: "error",
      reason: timedOut ? "vendor timeout" : scrubSecret(`network: ${error instanceof Error ? error.message : "error"}`, secret.value),
      latencyMs,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** V9: one `record` event per created vendor record, for the owner's list and bulk delete. */
export function logVendorRecord(demo: OutboundDemo, alias: string, record: NonNullable<RunResult["record"]>): void {
  prisma.demoEvent
    .create({
      data: {
        demoId: demo.contentId,
        kind: "record",
        path: `${record.vendor}:${record.createPath}:${record.id}`.slice(0, 512),
        outcome: "ok",
        reason: `${alias} · account ${record.accountId}`.slice(0, 255),
        draft: demo.draft,
      },
    })
    .catch(() => undefined);
}
