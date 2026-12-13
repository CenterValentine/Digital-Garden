/**
 * `pnpm demos:deps:smoke` — the demo dependency list against a real database
 * (LIVE-DEMOS-PLAN §16, L2e). Local only; no network (every package it asks
 * about resolves before the registry would be read).
 *
 *   DATABASE_URL=<local> pnpm demos:deps:smoke
 *
 * Pass DATABASE_URL alone: without RESEND_API_KEY the owner emails the writer
 * sends are recorded as skipped, never delivered. A throwaway
 * DEMO_DEPS_SIGNING_KEY is made for the run. The list, the requests, the
 * sessions, rate-limit counters and email rows it creates are restored or
 * deleted in `finally`.
 */

import { randomBytes } from "node:crypto";
import { prisma } from "../lib/database/client";
import type { Prisma } from "../lib/database/generated/prisma";
import {
  commandDependencyRefusal,
  dependencyPreflight,
  dependencyStatus,
  dependencyStatusFor,
  loadTrustList,
  managedPnpmWorkspace,
  requestDependency,
  writeTrustList,
} from "../extensions/live-demos/server/deps";
import { resolveDependencyTrust } from "../extensions/live-demos/lib/deps";
import type { DemoPlanWithContent, DemoRecord } from "../extensions/live-demos/server/service";

const dbHost = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();
if (!["localhost", "127.0.0.1"].includes(dbHost)) {
  console.error("smoke-demo-deps — refusing: a local DATABASE_URL is required");
  process.exit(1);
}
process.env.DEMO_DEPS_SIGNING_KEY = randomBytes(32).toString("base64url");

let passes = 0;
let failures = 0;
function check(ok: boolean, label: string, detail?: unknown) {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `  [${JSON.stringify(detail)?.slice(0, 400)}]`}`);
}
const settle = () => new Promise((r) => setTimeout(r, 500));

const LIST_KEY = "liveDemos.deps.list";
const REQUESTS_KEY = "liveDemos.deps.requests";

async function main() {
  const owner = await prisma.user.findFirst({ where: { role: "owner" }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!owner) throw new Error("no owner in the local database");
  const startedAt = new Date();
  const saved = await prisma.platformSetting.findMany({ where: { key: { in: [LIST_KEY, REQUESTS_KEY] } } });
  const fresh = await prisma.session.create({ data: { userId: owner.id, token: `deps-smoke-${randomBytes(12).toString("hex")}`, expiresAt: new Date(Date.now() + 3600_000) }, select: { id: true } });
  const stale = await prisma.session.create({
    data: { userId: owner.id, token: `deps-smoke-${randomBytes(12).toString("hex")}`, expiresAt: new Date(Date.now() + 3600_000), createdAt: new Date(Date.now() - 2 * 3600_000) },
    select: { id: true },
  });
  const asOwner = { kind: "owner" as const, userId: owner.id, sessionId: fresh.id };
  const PKG = "left-pad";

  try {
    await prisma.platformSetting.deleteMany({ where: { key: { in: [LIST_KEY, REQUESTS_KEY] } } });

    // ── The writer ──────────────────────────────────────────────────────
    check(resolveDependencyTrust(PKG, (await loadTrustList()).entries).status === "unknown", `${PKG} starts unknown`);
    const stalely = await writeTrustList({ op: "approve", name: PKG }, { ...asOwner, sessionId: stale.id });
    check(!stalely.ok && stalely.needsFreshSignIn === true, "a sign-in older than 30 minutes can't change the list", stalely);
    const bySystem = await writeTrustList({ op: "approve", name: PKG }, { kind: "system" });
    check(!bySystem.ok, "the request flow can't approve", bySystem);
    const approved = await writeTrustList({ op: "approve", name: PKG, reason: "smoke" }, asOwner);
    check(approved.ok, "the owner approves with a fresh sign-in", approved);
    check(resolveDependencyTrust(PKG, (await loadTrustList()).entries).status === "trusted", `${PKG} is trusted after approval`);
    check((await writeTrustList({ op: "approve", name: "react*" }, asOwner)).ok === false, "a name prefix can't be approved");

    // ── A database-only write can't add trust ───────────────────────────
    const row = await prisma.platformSetting.findUnique({ where: { key: LIST_KEY } });
    const value = row!.value as { entries: Array<Record<string, unknown>>; audit: unknown[] };
    value.entries.push({ name: "evil-pkg", kind: "allow", source: "owner", at: new Date().toISOString(), by: owner.id, sig: "forged" });
    await prisma.platformSetting.update({ where: { key: LIST_KEY }, data: { value: value as unknown as Prisma.InputJsonValue } });
    const tampered = await loadTrustList();
    check(tampered.failedClosed && tampered.rejected.some((e) => e.name === "evil-pkg"), "an entry written straight into the database fails the signature check", tampered.rejected);
    check(resolveDependencyTrust("evil-pkg", tampered.entries).status === "unknown", "…and is ignored");
    check(resolveDependencyTrust(PKG, tampered.entries).status === "unknown", "…and the whole list fails closed to the seed (even the genuine approval)");
    check(resolveDependencyTrust("react", tampered.entries).status === "trusted", "…while the seed still works");
    await settle();
    const alert = await prisma.emailDelivery.findFirst({ where: { kind: "demo_deps_failed_closed", createdAt: { gte: startedAt } } });
    check(!!alert, "…and the owner is emailed (recorded as skipped without a mail key)", alert?.status);

    const repaired = await writeTrustList({ op: "approve", name: PKG }, asOwner);
    const after = await loadTrustList();
    check(repaired.ok && !after.failedClosed && resolveDependencyTrust(PKG, after.entries).status === "trusted", "the owner's next change drops the bad entry and the list verifies again");
    check(after.audit.some((a) => a.action === "dropped-unsigned" && a.name.includes("evil-pkg")), "…and the audit trail records the dropped entry");

    // ── Requests (no network: each resolves before the registry is read) ─
    const demo = { id: "00000000-0000-4000-8000-000000000001", title: "Deps smoke demo" };
    const trusted = await requestDependency({ name: "react", reason: "UI", demo, userId: owner.id });
    check(trusted.status === "trusted", "asking for a seeded package says it's already trusted", trusted);
    const exotic = await requestDependency({ name: "git+https://github.com/a/b.git", reason: "x", demo, userId: owner.id });
    check(exotic.status === "refused", "a non-registry spec can't even be requested", exotic);
    const denied = await writeTrustList({ op: "deny", name: PKG, reason: "Use String.prototype.padStart" }, asOwner);
    check(denied.ok, "the owner denies with a reason");
    const askDenied = await requestDependency({ name: PKG, reason: "padding", demo, userId: owner.id });
    check(askDenied.status === "denied" && askDenied.message.includes("padStart"), "a denied package's request returns the owner's reason", askDenied);
    const status = await dependencyStatus(owner.id, PKG);
    check(/denied/.test(status.text) && status.text.includes("padStart"), "garden_dependency_status reports the denial", status.text);
    check((await writeTrustList({ op: "deny", name: "react" }, asOwner)).ok === false, "a denial needs a reason");

    // Seed a pending request + an approval to see the status line.
    await prisma.platformSetting.upsert({
      where: { key: REQUESTS_KEY },
      update: {},
      create: { key: REQUESTS_KEY, value: [] },
    });
    const requests = [
      { id: "r1", name: "chartist", reason: "charts", demos: [demo], requestedBy: owner.id, at: new Date().toISOString(), status: "pending" },
      { id: "r2", name: "is-even", reason: "math", demos: [demo], requestedBy: owner.id, at: new Date().toISOString(), status: "pending" },
    ];
    await prisma.platformSetting.update({ where: { key: REQUESTS_KEY }, data: { value: requests as unknown as Prisma.InputJsonValue } });
    await writeTrustList({ op: "approve", name: "is-even" }, asOwner);
    const line = await dependencyStatusFor(owner.id);
    check(line.line.startsWith("Dependency requests:") && line.line.includes("is-even approved") && line.line.includes("chartist pending"), "the status line demo results carry", line.line);
    await writeTrustList({ op: "revoke", name: "is-even" }, asOwner);
    check(resolveDependencyTrust("is-even", (await loadTrustList()).entries).status === "unknown", "revoking takes the trust away");
    check((await dependencyStatusFor(owner.id)).line.includes("is-even revoked"), "…and the request shows revoked");
    await writeTrustList({ op: "undo-deny", name: PKG }, asOwner);
    check(resolveDependencyTrust(PKG, (await loadTrustList()).entries).status === "unknown", "undoing a denial returns it to unknown");

    // ── Enforcement on a demo's files (no DB demo needed) ───────────────
    const rootId = "00000000-0000-4000-8000-0000000000aa";
    const record = { contentId: rootId, siteRootId: null, ownerId: owner.id } as unknown as DemoRecord;
    const site = {
      plan: { entries: [{ path: "index.html", nodeId: "n-index", kind: "html" }], skipped: [], invalid: [], collisions: [] },
      texts: new Map([
        ["n-pkg", JSON.stringify({ dependencies: { react: "^19.0.0", chartist: "^1.3.0" } })],
        ["n-index", '<script src="https://unpkg.com/alpinejs"></script>'],
      ]),
      files: new Map(),
      stamps: new Map(),
      languages: new Map(),
      nodes: [
        { id: "n-pkg", parentId: rootId, title: "package.json", contentType: "code" },
        { id: "n-index", parentId: rootId, title: "index.html", contentType: "html" },
      ],
    } as unknown as DemoPlanWithContent;
    const preflight = { blocked: false, issues: [] as Array<{ severity: string; code: string; message: string; path?: string }> };
    await dependencyPreflight(record, site, preflight as never, { toolchain: true, files: [{ path: "index.html", text: '<script src="https://unpkg.com/alpinejs"></script>' }] });
    const codes = preflight.issues.map((i) => i.code).sort();
    check(preflight.blocked && codes.includes("dependency-untrusted") && codes.includes("needs-lockfile") && codes.includes("cdn-unpinned"), "publish refuses an untrusted dependency and a missing lockfile, and warns on an unpinned CDN import", codes);
    const refusal = await commandDependencyRefusal(record, site);
    check(!!refusal && refusal.includes("chartist") && refusal.includes("garden_dependency_request"), "a cloud command is refused before it runs", refusal);
    const pnpm = await managedPnpmWorkspace(record, site);
    check(!!pnpm && pnpm.includes("minimumReleaseAge: 10080") && pnpm.includes("esbuild: true"), "the managed pnpm-workspace.yaml is generated for the demo");
  } finally {
    await settle();
    await prisma.platformSetting.deleteMany({ where: { key: { in: [LIST_KEY, REQUESTS_KEY] } } });
    for (const row of saved) await prisma.platformSetting.create({ data: { key: row.key, value: row.value as Prisma.InputJsonValue, updatedById: row.updatedById } });
    await prisma.session.deleteMany({ where: { id: { in: [fresh.id, stale.id] } } });
    await prisma.rateLimitCounter.deleteMany({ where: { OR: [{ key: { startsWith: "demo-deps-" } }, { key: { contains: `demo-deps-request:${owner.id}` } }] } });
    await prisma.emailDelivery.deleteMany({ where: { kind: { startsWith: "demo_deps_" }, createdAt: { gte: startedAt } } });
  }
  console.log(`\n${passes} passed, ${failures} failed`);
  if (failures) process.exitCode = 1;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
