/**
 * Account probes (LIVE-DEMOS-PLAN §15.8, V2): ask the vendor which account a
 * key belongs to, so a test key can't be swapped for a production key under
 * the same name. Runs when an entry is saved, when an action is switched on,
 * and before a call whose pin is older than a day.
 */

import { prisma } from "@/lib/database/client";
import type { EnvAccountPin } from "@/lib/domain/env/entries";
import { accountAllowed, liveKeyVendor, VENDOR_LIMITS, VENDOR_PROFILES, type VendorId } from "../lib/vendors";

export async function probeVendorKey(vendor: VendorId, key: string): Promise<{ pin?: EnvAccountPin; error?: string }> {
  const profile = VENDOR_PROFILES[vendor];
  if (liveKeyVendor(key)) return { error: `That's a live ${profile.label} key. Demos use test keys only.` };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VENDOR_LIMITS.timeoutMs);
  try {
    const res = await fetch(`${profile.baseUrl}${profile.probe.path}`, {
      method: profile.probe.method,
      headers: { Authorization: `Bearer ${key}`, ...(profile.extraHeaders ?? {}) },
      redirect: "manual",
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) return { error: `${profile.label} refused the key (${res.status}).` };
    if (!res.ok) return { error: `${profile.label} answered ${res.status} to the account check.` };
    const parsed = profile.probe.parse(await res.json().catch(() => null));
    if (!parsed) return { error: `${profile.label}'s account check returned something unexpected.` };
    return { pin: { vendor, accountId: parsed.accountId, kind: parsed.kind, label: parsed.label, checkedAt: new Date().toISOString() } };
  } catch (error) {
    return { error: controller.signal.aborted ? `${profile.label} didn't answer the account check in time.` : `The account check failed: ${error instanceof Error ? error.message : "network error"}.` };
  } finally {
    clearTimeout(timer);
  }
}

// ── Test accounts I own (Settings → Live Demos) ────────────────────────────

export interface TestAccount {
  vendor: VendorId;
  accountId: string;
  label: string;
  addedAt: string;
}

/** Per user, in PlatformSetting (no migration). Written only by the owner's settings route — never by an AI. */
function testAccountsKey(userId: string): string {
  return `liveDemos.testAccounts:${userId}`;
}

export async function listTestAccounts(userId: string): Promise<TestAccount[]> {
  const row = await prisma.platformSetting.findUnique({ where: { key: testAccountsKey(userId) } }).catch(() => null);
  const raw = Array.isArray(row?.value) ? (row?.value as unknown[]) : [];
  return raw
    .filter((a): a is TestAccount => !!a && typeof a === "object" && typeof (a as TestAccount).accountId === "string" && (a as TestAccount).vendor in VENDOR_PROFILES)
    .slice(0, 50);
}

export async function saveTestAccounts(userId: string, accounts: TestAccount[]): Promise<void> {
  const clean = accounts
    .filter((a) => a.vendor in VENDOR_PROFILES && /^[A-Za-z0-9._:-]{1,80}$/.test(a.accountId))
    .map((a) => ({ vendor: a.vendor, accountId: a.accountId, label: String(a.label ?? "").slice(0, 80), addedAt: a.addedAt || new Date().toISOString() }))
    .slice(0, 50);
  await prisma.platformSetting.upsert({
    where: { key: testAccountsKey(userId) },
    update: { value: clean, updatedById: userId },
    create: { key: testAccountsKey(userId), value: clean, updatedById: userId },
  });
}

/** May this pinned account be called? Production never, even when listed. */
export async function pinAllowed(userId: string, pin: EnvAccountPin): Promise<{ ok: boolean; reason?: string }> {
  const listed = (await listTestAccounts(userId)).some((a) => a.vendor === pin.vendor && a.accountId === pin.accountId);
  return accountAllowed(pin.kind, listed);
}
