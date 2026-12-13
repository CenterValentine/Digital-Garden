/**
 * Records a demo created in a vendor test account (V9): the owner's list and
 * bulk delete in the Live Demo tab. Nothing is deleted automatically.
 *
 * Each `record` DemoEvent names the vendor, the create path and the id; the
 * key comes from the action that created it (the current file, else the
 * published release). DELETE is never callable from a page (V4) — only from
 * here, signed in as the owner.
 */

import { prisma } from "@/lib/database/client";
import { liveKeyVendor, VENDOR_LIMITS, VENDOR_PROFILES, isVendorId } from "../lib/vendors";
import type { ResolvedAction } from "../lib/actions";
import { readDemoSecret } from "./env";
import type { DemoRecord } from "./service";

export interface RecordDeleteOutcome {
  deleted: number;
  failed: Array<{ id: string; error: string }>;
}

export async function deleteDemoRecords(demo: DemoRecord, eventIds: string[], actions: ResolvedAction[]): Promise<RecordDeleteOutcome> {
  const events = await prisma.demoEvent.findMany({
    where: { id: { in: eventIds.slice(0, 100) }, demoId: demo.contentId, kind: "record", outcome: "ok" },
    select: { id: true, path: true, reason: true },
  });
  const outcome: RecordDeleteOutcome = { deleted: 0, failed: [] };
  for (const event of events) {
    const parts = (event.path ?? "").split(":");
    const vendor = parts[0];
    const id = parts[parts.length - 1] ?? "";
    const createPath = parts.slice(1, -1).join(":");
    const alias = (event.reason ?? "").split(" · ")[0];
    if (!isVendorId(vendor) || !id) {
      outcome.failed.push({ id, error: "unreadable record" });
      continue;
    }
    const profile = VENDOR_PROFILES[vendor];
    const deletePath = profile.deleteRecordPath?.(createPath);
    const action = actions.find((a) => a.alias === alias && a.vendor?.profile === vendor);
    if (!deletePath || !action?.vendor) {
      outcome.failed.push({ id, error: deletePath ? `the action "${alias}" is gone, so its key is unknown` : `${profile.label} records from ${createPath} can't be deleted here` });
      continue;
    }
    const secret = await readDemoSecret(demo, action.vendor.secret);
    if (!secret.value || liveKeyVendor(secret.value)) {
      outcome.failed.push({ id, error: secret.error ?? "no usable key" });
      continue;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VENDOR_LIMITS.timeoutMs);
    try {
      const res = await fetch(`${profile.baseUrl}${deletePath.replace(":id", encodeURIComponent(id))}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${secret.value}`, ...(profile.extraHeaders ?? {}) },
        redirect: "manual",
        signal: controller.signal,
      });
      // 404: already gone — the record is still off the list.
      if (res.ok || res.status === 404) {
        await prisma.demoEvent.update({ where: { id: event.id }, data: { outcome: "deleted" } });
        outcome.deleted++;
      } else outcome.failed.push({ id, error: `${profile.label} answered ${res.status}` });
    } catch {
      outcome.failed.push({ id, error: `${profile.label} couldn't be reached` });
    } finally {
      clearTimeout(timer);
    }
  }
  return outcome;
}
