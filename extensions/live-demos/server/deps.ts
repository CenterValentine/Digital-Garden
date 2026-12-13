import "server-only";

/**
 * Demo dependencies on the server (LIVE-DEMOS-PLAN §16, L2e).
 *
 *  - The trusted list = the code seed (../lib/deps.ts) + signed additions and
 *    denials in PlatformSetting `liveDemos.deps.list` (no new table, D26).
 *  - ONE writer, `writeTrustList`. Owner decisions reach it only from the
 *    admin route (app/api/live-demos/dependencies) under requireRole("owner")
 *    and a fresh sign-in, which the writer checks AGAIN; the request flow may
 *    only auto-accept or auto-deny, and the writer re-derives that decision
 *    from registry metadata it fetches itself. No MCP tool, chat tool or
 *    gateway path approves anything (`demos:deps:check` scans for writers).
 *  - DG never installs, downloads, imports or runs a demo package (D40): it
 *    reads registry JSON, OSV.dev and the demo's package.json/lockfile TEXT.
 */

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { logger } from "@/lib/core/logger";
import { consumeRateLimit } from "@/lib/infrastructure/rate-limiting/service";
import { notifyOwnersInBackground } from "@/lib/infrastructure/email/owner-alerts";
import { appUrl } from "@/lib/infrastructure/email/links";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import {
  LOCKFILE_NAMES,
  PNPM_WORKSPACE_FILE,
  RELEASE_AGE_MS,
  UNSUPPORTED_LOCKFILES,
  applyManagedPnpmBlock,
  autoAcceptDecision,
  checkDemoDependencies,
  dependencyStatusLine,
  directDependencies,
  installScriptAllowList,
  isPackageName,
  isScopePattern,
  judgeDirectDependency,
  lookAlikeOf,
  resolveDependencyTrust,
  trustedNames,
  versionKey,
  versionsToCheck,
  type AutoAcceptClass,
  type DepEntry,
  type DependencyIssue,
  type DependencyRequest,
  type DependencyRequestStatus,
  type PackageSignals,
} from "../lib/deps";
import { entrySignatureValid, signEntry, usableSigningKey, verifyEntries, type VerifiedList } from "../lib/deps-signing";
import type { DemoPreflightResult } from "../lib/preflight";
import type { DemoPlanWithContent, DemoRecord } from "./service";

/** Storage keys — raw PlatformSetting rows, NOT registry switches, so the generic admin PATCH can't write them. */
const LIST_KEY = "liveDemos.deps.list";
const REQUESTS_KEY = "liveDemos.deps.requests";
const DIGEST_KEY = "liveDemos.deps.digest";

/** An owner decision needs a sign-in this recent (§16.4). */
export const FRESH_SIGN_IN_MS = 30 * 60 * 1000;
const AUDIT_KEEP = 500;
const REQUESTS_KEEP = 300;

export interface DepAuditItem {
  at: string;
  action: TrustOpKind | "dropped-unsigned";
  name: string;
  by: string;
  reason?: string;
}

interface StoredList {
  entries: DepEntry[];
  audit: DepAuditItem[];
}

function signingKey(): string | undefined {
  return process.env.DEMO_DEPS_SIGNING_KEY;
}

function readStoredList(value: unknown): StoredList {
  const v = value && typeof value === "object" && !Array.isArray(value) ? (value as Partial<StoredList>) : {};
  return { entries: Array.isArray(v.entries) ? v.entries : [], audit: Array.isArray(v.audit) ? v.audit : [] };
}

// ── Reading the list (fail closed) ────────────────────────────────────────

export interface TrustList extends VerifiedList {
  audit: DepAuditItem[];
}

/**
 * The verified list. A bad signature (someone wrote the database) or a
 * missing key drops every addition — only the seed and denials apply — and
 * emails the owner (at most every 6 hours).
 */
export async function loadTrustList(): Promise<TrustList> {
  let stored: StoredList = { entries: [], audit: [] };
  try {
    const row = await prisma.platformSetting.findUnique({ where: { key: LIST_KEY } });
    stored = readStoredList(row?.value);
  } catch {
    // An unreadable table reads as "seed only" — closed, never open.
  }
  const verified = verifyEntries(stored.entries, signingKey());
  if (verified.failedClosed) void alertFailedClosed(verified);
  return { ...verified, audit: stored.audit };
}

async function alertFailedClosed(verified: VerifiedList): Promise<void> {
  try {
    const lease = await consumeRateLimit({ key: "demo-deps-list-failed-closed", limit: 1, windowSeconds: 6 * 3600, quiet: true });
    if (!lease.ok) return;
    logger.error({ layer: "content", event: "demo_deps:list_failed_closed", summary: "the demo dependency list failed its signature check", attrs: { rejected: verified.rejected.length, keyMissing: verified.keyMissing } });
    notifyOwnersInBackground({
      kind: "demo_deps_failed_closed",
      subject: "Demo dependency list failed its signature check",
      heading: verified.keyMissing ? "The dependency signing key is missing" : "Someone changed the dependency list outside the garden",
      paragraphs: verified.keyMissing
        ? ["DEMO_DEPS_SIGNING_KEY isn't set (or is too short), so approvals can't be checked. Demos fall back to the built-in list until it's set again."]
        : [
            `${verified.rejected.length} entr${verified.rejected.length === 1 ? "y" : "ies"} in the demo dependency list didn't match their signature: ${verified.rejected.slice(0, 5).map((e) => e.name).join(", ")}.`,
            "Only the garden's own writer can sign entries, so the database was changed directly. Every approval is ignored until you act; denials still apply. Review the list, then approve again — that drops the bad entries.",
          ],
      action: { label: "Open Dependencies", url: appUrl("/admin/live-demos#dependencies") },
    });
  } catch {
    // never throws
  }
}

// ── The one writer ────────────────────────────────────────────────────────

export type TrustOpKind = "approve" | "deny" | "revoke" | "undo-deny" | "auto-accept" | "auto-deny";
const OWNER_OPS: readonly TrustOpKind[] = ["approve", "deny", "revoke", "undo-deny"];

/** Flat on purpose (`strict: false`). */
export interface TrustOp {
  op: TrustOpKind;
  /** A package name, or `@scope/*` (owner approvals/denials only). */
  name: string;
  /** Approvals of an exact name: may it run install scripts? */
  installScripts?: boolean;
  reason?: string;
}

/** Flat on purpose. `system` = the request flow (auto-accept / auto-deny only). */
export interface TrustActor {
  kind: "owner" | "system";
  userId?: string;
  sessionId?: string;
}

export interface TrustWriteResult {
  ok: boolean;
  error?: string;
  /** The owner must sign in again first. */
  needsFreshSignIn?: boolean;
}

/** Was this session signed in within FRESH_SIGN_IN_MS? (`createdAt` never moves; renewals only extend `expiresAt`.) */
export async function sessionIsFresh(sessionId: string | undefined, userId: string | undefined): Promise<boolean> {
  if (!sessionId || !userId) return false;
  const row = await prisma.session.findUnique({ where: { id: sessionId }, select: { userId: true, createdAt: true, expiresAt: true } }).catch(() => null);
  if (!row || row.userId !== userId || row.expiresAt.getTime() < Date.now()) return false;
  return Date.now() - row.createdAt.getTime() <= FRESH_SIGN_IN_MS;
}

/**
 * THE writer of the trusted list. Everything that changes trust comes through
 * here, re-checks its own authority, signs, audits and emails.
 */
export async function writeTrustList(change: TrustOp, actor: TrustActor): Promise<TrustWriteResult> {
  const key = signingKey();
  if (!usableSigningKey(key)) return { ok: false, error: "DEMO_DEPS_SIGNING_KEY isn't set on this server (32+ characters), so nothing can be approved." };
  const name = String(change.name ?? "").trim();
  const isOwnerOp = OWNER_OPS.includes(change.op);

  if (isOwnerOp) {
    if (actor.kind !== "owner" || !actor.userId) return { ok: false, error: "Only the owner changes the dependency list." };
    const user = await prisma.user.findUnique({ where: { id: actor.userId }, select: { role: true } });
    if (user?.role !== "owner") return { ok: false, error: "Only the owner changes the dependency list." };
    if (!(await sessionIsFresh(actor.sessionId, actor.userId))) {
      return { ok: false, needsFreshSignIn: true, error: "Sign in again to change the dependency list (a sign-in from the last 30 minutes is required)." };
    }
    if (!isPackageName(name) && !isScopePattern(name)) return { ok: false, error: `"${name}" isn't a package name or an @scope/* pattern.` };
    if (change.op === "deny" && !String(change.reason ?? "").trim()) return { ok: false, error: "A denial needs a reason — it goes back to the AI so it picks something else." };
  } else {
    if (actor.kind !== "system") return { ok: false, error: "Only the request flow auto-accepts." };
    if (!isPackageName(name)) return { ok: false, error: `"${name}" isn't a package name.` };
  }

  // Auto decisions are re-derived HERE from metadata the writer fetches itself:
  // no caller can hand in a verdict.
  let autoClass: AutoAcceptClass | undefined;
  let autoReason: string | undefined;
  if (!isOwnerOp) {
    const list = await loadTrustList();
    const signals = await fetchPackageSignals(name, trustedNames(list.entries));
    const decision = autoAcceptDecision(signals, new Date());
    if (change.op === "auto-accept" && !decision.accept) return { ok: false, error: `Not auto-accepted: ${decision.reasons.join(" ")}` };
    if (change.op === "auto-deny" && !decision.deny) return { ok: false, error: "Not auto-denied: OSV.dev has no malicious record." };
    autoClass = decision.autoClass;
    autoReason = decision.deny ? decision.reasons.join(" ") : undefined;
  }

  const by = isOwnerOp ? actor.userId! : "auto";
  const now = new Date().toISOString();
  const reason = (autoReason ?? String(change.reason ?? "").trim()).slice(0, 500) || undefined;

  await prisma.$transaction(async (tx) => {
    await tx.platformSetting.upsert({ where: { key: LIST_KEY }, update: {}, create: { key: LIST_KEY, value: { entries: [], audit: [] } } });
    await tx.$queryRaw`SELECT key FROM "PlatformSetting" WHERE key = ${LIST_KEY} FOR UPDATE`;
    const row = await tx.platformSetting.findUnique({ where: { key: LIST_KEY } });
    const stored = readStoredList(row?.value);
    // Never re-sign what didn't verify: a write keeps only entries whose signature checks.
    let entries = stored.entries.filter((e) => entrySignatureValid(e, key));
    const dropped = stored.entries.filter((e) => !entries.includes(e));
    const audit = [...stored.audit];
    if (dropped.length) {
      audit.push({ at: now, action: "dropped-unsigned", name: dropped.map((e) => String(e?.name)).join(", ").slice(0, 300), by, reason: "signature didn't match" });
    }

    if (change.op === "approve" || change.op === "auto-accept") {
      entries = entries.filter((e) => e.name !== name);
      const entry: DepEntry = {
        name,
        kind: "allow",
        installScripts: change.op === "approve" && !isScopePattern(name) && change.installScripts === true ? true : undefined,
        source: change.op === "approve" ? "owner" : "auto",
        autoClass,
        reason,
        at: now,
        by,
      };
      entries.push({ ...entry, sig: signEntry(entry, key) });
    } else if (change.op === "deny" || change.op === "auto-deny") {
      entries = entries.filter((e) => e.name !== name);
      const entry: DepEntry = { name, kind: "deny", source: change.op === "deny" ? "owner" : "auto", reason, at: now, by };
      entries.push({ ...entry, sig: signEntry(entry, key) });
    } else if (change.op === "revoke") {
      entries = entries.filter((e) => !(e.kind === "allow" && e.name === name));
    } else if (change.op === "undo-deny") {
      entries = entries.filter((e) => !(e.kind === "deny" && e.name === name));
    }
    audit.push({ at: now, action: change.op, name, by, reason });
    const value = { entries, audit: audit.slice(-AUDIT_KEEP) };
    await tx.platformSetting.update({ where: { key: LIST_KEY }, data: { value: value as unknown as Prisma.InputJsonValue, updatedById: isOwnerOp ? actor.userId : null } });
  });

  const status: Record<TrustOpKind, DependencyRequestStatus> = {
    approve: "approved",
    "auto-accept": "auto-approved",
    deny: "denied",
    "auto-deny": "auto-denied",
    revoke: "revoked",
    "undo-deny": "pending",
  };
  await settleRequests(name, status[change.op], reason).catch(() => undefined);

  if (change.op === "approve") {
    notifyOwnersInBackground({
      kind: "demo_deps_approved",
      subject: `Demo dependency approved: ${name}`,
      heading: `${name} is now trusted for demos`,
      paragraphs: [
        `It was approved in Admin → Live Demos → Dependencies${change.installScripts ? ", with install scripts allowed" : ""}.`,
        "If this wasn't you, revoke it there and sign out every session.",
      ],
      action: { label: "Open Dependencies", url: appUrl("/admin/live-demos#dependencies") },
      triggeredByUserId: actor.userId,
    });
  }
  return { ok: true };
}

// ── Requests ──────────────────────────────────────────────────────────────

async function readRequests(): Promise<DependencyRequest[]> {
  const row = await prisma.platformSetting.findUnique({ where: { key: REQUESTS_KEY } }).catch(() => null);
  return Array.isArray(row?.value) ? (row!.value as unknown as DependencyRequest[]) : [];
}

async function updateRequests(fn: (requests: DependencyRequest[]) => DependencyRequest[]): Promise<DependencyRequest[]> {
  return prisma.$transaction(async (tx) => {
    await tx.platformSetting.upsert({ where: { key: REQUESTS_KEY }, update: {}, create: { key: REQUESTS_KEY, value: [] } });
    await tx.$queryRaw`SELECT key FROM "PlatformSetting" WHERE key = ${REQUESTS_KEY} FOR UPDATE`;
    const row = await tx.platformSetting.findUnique({ where: { key: REQUESTS_KEY } });
    const current = Array.isArray(row?.value) ? (row!.value as unknown as DependencyRequest[]) : [];
    let next = fn(current);
    if (next.length > REQUESTS_KEEP) {
      const pending = next.filter((r) => r.status === "pending");
      const decided = next.filter((r) => r.status !== "pending").slice(-(REQUESTS_KEEP - pending.length));
      next = [...pending, ...decided].sort((a, b) => a.at.localeCompare(b.at));
    }
    await tx.platformSetting.update({ where: { key: REQUESTS_KEY }, data: { value: next as unknown as Prisma.InputJsonValue } });
    return next;
  });
}

async function settleRequests(name: string, status: DependencyRequestStatus, reason?: string): Promise<void> {
  const now = new Date().toISOString();
  await updateRequests((all) =>
    all.map((r) => {
      if (r.name !== name) return r;
      if (status === "revoked" && !(r.status === "approved" || r.status === "auto-approved")) return r;
      if (status === "pending" && !(r.status === "denied" || r.status === "auto-denied")) return r;
      return { ...r, status, decidedAt: now, decisionReason: status === "denied" || status === "auto-denied" ? reason : undefined };
    }),
  );
}

/** Flat on purpose (`strict: false`). */
export interface DependencyRequestOutcome {
  status: "trusted" | "pending" | "denied" | "refused";
  message: string;
  autoClass?: AutoAcceptClass;
  lookAlike?: string;
}

/** `chart.js@4.4.0` → `chart.js`; `@scope/x@^1` → `@scope/x`. */
function bareName(input: string): string {
  const value = input.trim().toLowerCase();
  const at = value.lastIndexOf("@");
  return at > 0 ? value.slice(0, at) : value;
}

/**
 * garden_dependency_request (§16.3). Trusted at once when an auto-accept class
 * fits; otherwise pending, and the owner gets an email (at most hourly).
 * Requesting never approves anything by itself.
 */
export async function requestDependency(input: { name: string; reason: string; demo: { id: string; title: string }; userId: string }): Promise<DependencyRequestOutcome> {
  const name = bareName(String(input.name ?? ""));
  if (!isPackageName(name)) {
    return { status: "refused", message: `"${input.name}" isn't a registry package name. Request packages by name (e.g. chart.js) — git, tarball, file and link specs are never allowed.` };
  }
  const reason = String(input.reason ?? "").trim().slice(0, 500);
  if (!reason) return { status: "refused", message: "Say why the demo needs it (reason) — the owner reads it." };

  const lease = await consumeRateLimit({ key: `demo-deps-request:${input.userId}`, limit: 30, windowSeconds: 3600, quiet: true });
  if (!lease.ok) return { status: "refused", message: "Too many dependency requests this hour. Wait, or use a package already on the list." };

  const list = await loadTrustList();
  const trust = resolveDependencyTrust(name, list.entries);
  if (trust.status === "trusted") return { status: "trusted", message: `${name} is already on the trusted list. Use it.` };
  if (trust.status === "denied") return { status: "denied", message: `${name} is denied: ${trust.reason} Pick another package; don't request it again.` };

  const existing = (await readRequests()).find((r) => r.name === name && r.status === "pending");
  if (existing) {
    await updateRequests((all) =>
      all.map((r) => (r.id === existing.id && !r.demos.some((d) => d.id === input.demo.id) ? { ...r, demos: [...r.demos, input.demo].slice(0, 20) } : r)),
    );
    return { status: "pending", message: `${name} is already waiting for the owner. Don't poll: later demo results say when it's decided.` };
  }

  const signals = await fetchPackageSignals(name, trustedNames(list.entries));
  const decision = autoAcceptDecision(signals, new Date());
  const request: DependencyRequest = {
    id: randomUUID(),
    name,
    reason,
    demos: [input.demo],
    requestedBy: input.userId,
    at: new Date().toISOString(),
    status: "pending",
    signals,
  };
  await updateRequests((all) => [...all, request]);

  if (decision.deny) {
    const wrote = await writeTrustList({ op: "auto-deny", name }, { kind: "system" });
    if (wrote.ok) return { status: "denied", message: `${name} is denied: ${decision.reasons.join(" ")} Pick another package.` };
  }
  if (decision.accept) {
    const wrote = await writeTrustList({ op: "auto-accept", name }, { kind: "system" });
    if (wrote.ok) {
      return { status: "trusted", autoClass: decision.autoClass, message: `${name} was trusted automatically (${decision.autoClass === "types" ? "type declarations" : "it meets the metadata bar"}). Use it; new versions still wait 7 days.` };
    }
  }
  void emailPendingRequests();
  return {
    status: "pending",
    lookAlike: signals.lookAlike,
    message: `${name} is waiting for the owner (Admin → Live Demos → Dependencies).${signals.lookAlike ? ` Note: its name is close to the trusted "${signals.lookAlike}" — did you mean that?` : ""} Don't poll: later demo results say when it's decided. Meanwhile, build with packages already on the list.`,
  };
}

async function emailPendingRequests(): Promise<void> {
  try {
    const lease = await consumeRateLimit({ key: "demo-deps-request-email", limit: 1, windowSeconds: 3600, quiet: true });
    if (!lease.ok) return;
    const pending = (await readRequests()).filter((r) => r.status === "pending");
    if (!pending.length) return;
    notifyOwnersInBackground({
      kind: "demo_deps_requested",
      subject: `${pending.length} demo dependenc${pending.length === 1 ? "y" : "ies"} waiting`,
      heading: "The AI asked for demo dependencies",
      paragraphs: pending.slice(0, 10).map((r) => `${r.name} — "${r.reason}" (${r.demos.map((d) => d.title).join(", ")})${r.signals?.lookAlike ? ` ⚠ close to ${r.signals.lookAlike}` : ""}`),
      action: { label: "Review requests", url: appUrl("/admin/live-demos#dependencies") },
    });
  } catch {
    // never throws
  }
}

/** The status line demo tool results carry (§16.3): this user's recent requests. */
export async function dependencyStatusFor(userId: string): Promise<{ line: string; requests: Array<Pick<DependencyRequest, "name" | "status" | "decisionReason">> }> {
  const since = Date.now() - 3 * 24 * 60 * 60 * 1000;
  const mine = (await readRequests().catch(() => []))
    .filter((r) => r.requestedBy === userId && (r.status === "pending" || Date.parse(r.decidedAt ?? r.at) >= since))
    .sort((a, b) => (b.decidedAt ?? b.at).localeCompare(a.decidedAt ?? a.at))
    .slice(0, 6)
    .map((r) => ({ name: r.name, status: r.status, decisionReason: r.decisionReason }));
  return { line: dependencyStatusLine(mine), requests: mine };
}

/** garden_dependency_status: one package, or this user's recent requests. */
export async function dependencyStatus(userId: string, name?: string): Promise<{ text: string; data: Record<string, unknown> }> {
  if (name) {
    const target = bareName(name);
    const trust = resolveDependencyTrust(target, (await loadTrustList()).entries);
    const request = (await readRequests()).filter((r) => r.name === target).pop();
    const text =
      trust.status === "trusted"
        ? `${target} is trusted (${trust.via}).${trust.installScripts ? " It may run install scripts." : ""}`
        : trust.status === "denied"
          ? `${target} is denied: ${trust.reason}`
          : request?.status === "pending"
            ? `${target} is waiting for the owner.`
            : `${target} isn't on the trusted list. Request it with garden_dependency_request.`;
    return { text, data: { name: target, status: trust.status, via: trust.via, installScripts: trust.installScripts, request: request ? { status: request.status, decisionReason: request.decisionReason } : null } };
  }
  const status = await dependencyStatusFor(userId);
  return { text: status.line || "No dependency requests in the last 3 days.", data: { requests: status.requests } };
}

// ── Registry, downloads and OSV (metadata only) ───────────────────────────

async function fetchCapped(url: string, init: { accept?: string; method?: string; body?: unknown; maxBytes: number; timeoutMs: number }): Promise<unknown> {
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers: { accept: init.accept ?? "application/json", ...(init.body ? { "content-type": "application/json" } : {}), "user-agent": "digital-garden-demo-deps" },
    body: init.body ? JSON.stringify(init.body) : undefined,
    redirect: "follow",
    signal: AbortSignal.timeout(init.timeoutMs),
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok || !response.body) throw new Error(`${new URL(url).host} answered ${response.status}`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > init.maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`${new URL(url).host} sent more than ${Math.round(init.maxBytes / 1e6)} MB`);
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function registryUrl(name: string): string {
  return `https://registry.npmjs.org/${name.replace("/", "%2f")}`;
}

interface FullDoc {
  "dist-tags"?: Record<string, string>;
  time?: Record<string, string>;
  versions?: Record<string, { deprecated?: string; scripts?: Record<string, string>; hasInstallScript?: boolean; gypfile?: boolean; dist?: { attestations?: { provenance?: unknown } } }>;
}

/** What the admin panel and the auto-accept bar need (§16.3, §16.5). */
export async function fetchPackageSignals(name: string, trusted: readonly string[]): Promise<PackageSignals> {
  const signals: PackageSignals = { name, exists: false, malicious: [], openHighOrCritical: [], advisoriesChecked: false, lookAlike: lookAlikeOf(name, trusted) };
  try {
    const [doc, downloads, osvAll] = await Promise.all([
      fetchCapped(registryUrl(name), { maxBytes: 64 * 1024 * 1024, timeoutMs: 30_000 }) as Promise<FullDoc | null>,
      fetchCapped(`https://api.npmjs.org/downloads/point/last-week/${name}`, { maxBytes: 64 * 1024, timeoutMs: 10_000 }).catch(() => null) as Promise<{ downloads?: number } | null>,
      fetchCapped("https://api.osv.dev/v1/query", { method: "POST", body: { package: { ecosystem: "npm", name } }, maxBytes: 8 * 1024 * 1024, timeoutMs: 15_000 }).catch(() => undefined) as Promise<{ vulns?: Array<{ id: string; aliases?: string[] }> } | null | undefined>,
    ]);
    if (osvAll !== undefined) {
      signals.advisoriesChecked = true;
      signals.malicious = (osvAll?.vulns ?? []).filter((v) => v.id.startsWith("MAL-") || (v.aliases ?? []).some((a) => a.startsWith("MAL-"))).map((v) => v.id);
    }
    if (!doc) {
      signals.error = "It isn't on the npm registry.";
      return signals;
    }
    signals.exists = true;
    const latest = doc["dist-tags"]?.latest;
    signals.latest = latest;
    signals.firstPublished = doc.time?.created;
    signals.latestPublished = latest ? doc.time?.[latest] : undefined;
    signals.weeklyDownloads = typeof downloads?.downloads === "number" ? downloads.downloads : undefined;
    const manifest = latest ? doc.versions?.[latest] : undefined;
    if (manifest) {
      const scripts = manifest.scripts ?? {};
      signals.installScripts = manifest.hasInstallScript === true || manifest.gypfile === true || ["preinstall", "install", "postinstall"].some((s) => typeof scripts[s] === "string");
      signals.provenance = !!manifest.dist?.attestations?.provenance;
      signals.deprecated = typeof manifest.deprecated === "string" && manifest.deprecated ? manifest.deprecated : undefined;
    }
    if (latest && signals.advisoriesChecked) {
      const open = (await fetchCapped("https://api.osv.dev/v1/query", { method: "POST", body: { package: { ecosystem: "npm", name }, version: latest }, maxBytes: 8 * 1024 * 1024, timeoutMs: 15_000 }).catch(() => undefined)) as
        | { vulns?: Array<{ id: string; database_specific?: { severity?: string } }> }
        | null
        | undefined;
      if (open === undefined) signals.advisoriesChecked = false;
      else signals.openHighOrCritical = (open?.vulns ?? []).filter((v) => /^(HIGH|CRITICAL)$/i.test(v.database_specific?.severity ?? "")).map((v) => v.id);
    }
  } catch (error) {
    signals.error = error instanceof Error ? error.message : "The registry couldn't be read.";
  }
  return signals;
}

/** `name@version` → publish time. Immutable facts, so remembered for the life of the instance. */
const versionTimes = new Map<string, string>();
const VERSION_TIMES_CAP = 50_000;

function remember(key: string, time: string): void {
  if (versionTimes.size >= VERSION_TIMES_CAP) versionTimes.delete(versionTimes.keys().next().value as string);
  versionTimes.set(key, time);
}

/**
 * When was each version published? The small metadata format (no `time`)
 * first: if the package hasn't changed in RELEASE_AGE days, none of its
 * versions is younger, so `modified` is a safe upper bound. Only a package
 * changed this week costs the full document.
 */
export async function publishTimesFor(versions: ReadonlyArray<{ name: string; version: string }>): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const byName = new Map<string, string[]>();
  for (const v of versions) {
    const key = versionKey(v.name, v.version);
    const known = versionTimes.get(key);
    if (known) out.set(key, known);
    else byName.set(v.name, [...(byName.get(v.name) ?? []), v.version]);
  }
  const names = [...byName.keys()];
  let next = 0;
  const worker = async () => {
    while (next < names.length) {
      const name = names[next++];
      const wanted = byName.get(name)!;
      try {
        const small = (await fetchCapped(registryUrl(name), { accept: "application/vnd.npm.install-v1+json", maxBytes: 24 * 1024 * 1024, timeoutMs: 20_000 })) as { modified?: string; versions?: Record<string, unknown> } | null;
        const modified = small?.modified ? Date.parse(small.modified) : NaN;
        const quiet = Number.isFinite(modified) && Date.now() - modified >= RELEASE_AGE_MS;
        let full: FullDoc | null = null;
        for (const version of wanted) {
          const key = versionKey(name, version);
          if (!small?.versions?.[version]) {
            out.set(key, null);
            continue;
          }
          if (quiet) {
            remember(key, small.modified!);
            out.set(key, small.modified!);
            continue;
          }
          full ??= (await fetchCapped(registryUrl(name), { maxBytes: 64 * 1024 * 1024, timeoutMs: 30_000 })) as FullDoc | null;
          const time = full?.time?.[version] ?? null;
          if (time) remember(key, time);
          out.set(key, time);
        }
      } catch {
        for (const version of wanted) out.set(versionKey(name, version), null);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, names.length) }, worker));
  return out;
}

// ── The demo's own files ──────────────────────────────────────────────────

/** A top-level text file of the demo's source (a text item, or a small upload). */
async function topLevelText(demo: DemoRecord, site: DemoPlanWithContent, name: string): Promise<string | undefined> {
  const rootId = demo.siteRootId ?? demo.contentId;
  const node = site.nodes.find((n) => n.parentId === rootId && n.title === name);
  if (!node) return undefined;
  const text = site.texts.get(node.id);
  if (text !== undefined) return text;
  const file = site.files.get(node.id);
  if (!file || file.size > 16 * 1024 * 1024) return undefined;
  const storage = await getUserStorageProvider(demo.ownerId, file.storageProvider as "r2" | "s3" | "vercel");
  const stream = await storage.getFileStream(file.storageKey);
  return new Response(stream).text();
}

function hasTopLevel(demo: DemoRecord, site: DemoPlanWithContent, name: string): boolean {
  const rootId = demo.siteRootId ?? demo.contentId;
  return site.nodes.some((n) => n.parentId === rootId && n.title === name);
}

/**
 * The publish check (§16.2) for a release: package.json + lockfile for a
 * toolchain build, CDN imports for every page. Adds to `preflight`.
 */
export async function dependencyPreflight(
  demo: DemoRecord,
  site: DemoPlanWithContent,
  preflight: DemoPreflightResult,
  input: { toolchain: boolean; files: ReadonlyArray<{ path: string; text?: string }> },
): Promise<DependencyIssue[]> {
  const list = await loadTrustList();
  const packageJson = input.toolchain ? await topLevelText(demo, site, "package.json") : undefined;
  let lockfile: { name: string; text: string } | undefined;
  if (input.toolchain) {
    for (const name of LOCKFILE_NAMES) {
      const text = await topLevelText(demo, site, name);
      if (text !== undefined) {
        lockfile = { name, text };
        break;
      }
    }
  }
  const unsupportedLockfile = input.toolchain ? UNSUPPORTED_LOCKFILES.find((name) => hasTopLevel(demo, site, name)) : undefined;
  const needed = versionsToCheck({ lockfile, files: input.files });
  const publishTimes = needed.length ? await publishTimesFor(needed) : new Map<string, string | null>();
  const issues = checkDemoDependencies({ packageJson, lockfile, unsupportedLockfile, toolchain: input.toolchain, entries: list.entries, publishTimes, files: input.files, now: new Date() });
  // One line per (code, package) is plenty: a 400-package lockfile mustn't drown the result.
  const seen = new Set<string>();
  for (const issue of issues) {
    const key = `${issue.code}|${issue.name ?? issue.path ?? issue.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    preflight.issues.push({ severity: issue.severity, code: issue.code, path: issue.path, message: issue.message });
    if (issue.severity === "block") preflight.blocked = true;
  }
  return issues;
}

/**
 * Before each cloud command (§16.2): the demo's direct dependencies must be
 * trusted, or the command doesn't run. No network — the list only.
 */
export async function commandDependencyRefusal(demo: DemoRecord, site: DemoPlanWithContent): Promise<string | null> {
  const packageJson = await topLevelText(demo, site, "package.json");
  if (packageJson === undefined) return null;
  const direct = directDependencies(packageJson);
  if (direct.error) return `${direct.error} Fix it before running commands.`;
  const list = await loadTrustList();
  const problems = direct.deps.map((dep) => judgeDirectDependency(dep.name, dep.spec, list.entries)).filter((issue): issue is DependencyIssue => !!issue);
  if (!problems.length) return null;
  return `Not run — package.json has dependencies the garden doesn't trust:\n- ${problems.map((p) => p.message).join("\n- ")}`;
}

/** The managed pnpm-workspace.yaml for this demo, or null when it's already current. */
export async function managedPnpmWorkspace(demo: DemoRecord, site: DemoPlanWithContent): Promise<string | null> {
  const list = await loadTrustList();
  const existing = await topLevelText(demo, site, PNPM_WORKSPACE_FILE);
  const next = applyManagedPnpmBlock(existing, installScriptAllowList(list.entries));
  return next === existing ? null : next;
}

// ── Admin ─────────────────────────────────────────────────────────────────

/** Which demos' package.json lists each package (for revocation). Owner-wide; demos are few. */
export async function demosUsingPackages(): Promise<Map<string, Array<{ id: string; title: string }>>> {
  const demos = await prisma.demoPayload.findMany({
    where: { content: { deletedAt: null } },
    select: { contentId: true, siteRootId: true, content: { select: { title: true } } },
    take: 500,
  });
  const byRoot = new Map(demos.map((d) => [d.siteRootId ?? d.contentId, { id: d.contentId, title: d.content.title }]));
  const files = await prisma.contentNode.findMany({
    where: { title: "package.json", deletedAt: null, parentId: { in: [...byRoot.keys()] } },
    select: { parentId: true, codePayload: { select: { code: true } } },
  });
  const out = new Map<string, Array<{ id: string; title: string }>>();
  for (const file of files) {
    const demo = byRoot.get(file.parentId!);
    if (!demo || !file.codePayload) continue;
    for (const dep of directDependencies(file.codePayload.code).deps) {
      const list = out.get(dep.name) ?? [];
      if (!list.some((d) => d.id === demo.id)) list.push(demo);
      out.set(dep.name, list);
    }
  }
  return out;
}

export interface DependencyAdminState {
  keyConfigured: boolean;
  failedClosed: boolean;
  rejected: string[];
  entries: Array<Omit<DepEntry, "sig"> & { usedBy: Array<{ id: string; title: string }> }>;
  requests: DependencyRequest[];
  audit: DepAuditItem[];
}

export async function dependencyAdminState(): Promise<DependencyAdminState> {
  const [list, requests, usage] = await Promise.all([loadTrustList(), readRequests(), demosUsingPackages().catch(() => new Map())]);
  const usedBy = (name: string) =>
    isScopePattern(name)
      ? [...usage.entries()].filter(([pkg]) => pkg.startsWith(name.slice(0, -1))).flatMap(([, demos]) => demos)
      : usage.get(name) ?? [];
  return {
    keyConfigured: usableSigningKey(signingKey()),
    failedClosed: list.failedClosed,
    rejected: list.rejected.map((e) => e.name),
    entries: list.entries.map(({ sig: _sig, ...rest }) => ({ ...rest, usedBy: usedBy(rest.name) })),
    requests: [...requests].reverse().slice(0, 100),
    audit: list.audit.slice(-50).reverse(),
  };
}

/** Daily digest of auto-accepts (§16.4), sent from the workspace sweep cron. */
export async function sendAutoAcceptDigest(now = new Date()): Promise<void> {
  try {
    const row = await prisma.platformSetting.findUnique({ where: { key: DIGEST_KEY } }).catch(() => null);
    const last = (row?.value as { lastAt?: string } | null)?.lastAt;
    if (last && now.getTime() - Date.parse(last) < 24 * 3600 * 1000) return;
    const since = last ? Date.parse(last) : now.getTime() - 24 * 3600 * 1000;
    const { audit } = await loadTrustList();
    const autos = audit.filter((a) => (a.action === "auto-accept" || a.action === "auto-deny") && Date.parse(a.at) > since);
    await prisma.platformSetting.upsert({ where: { key: DIGEST_KEY }, update: { value: { lastAt: now.toISOString() } }, create: { key: DIGEST_KEY, value: { lastAt: now.toISOString() } } });
    if (!autos.length) return;
    notifyOwnersInBackground({
      kind: "demo_deps_digest",
      subject: `Demo dependencies decided automatically (${autos.length})`,
      heading: "Automatic dependency decisions, last 24 hours",
      paragraphs: autos.slice(0, 30).map((a) => `${a.action === "auto-accept" ? "Trusted" : "Denied"}: ${a.name}${a.reason ? ` — ${a.reason}` : ""}`),
      action: { label: "Review (Undo is there)", url: appUrl("/admin/live-demos#dependencies") },
    });
  } catch (error) {
    logger.warn({ layer: "content", event: "demo_deps:digest_failed", summary: "couldn't send the dependency digest", error });
  }
}
