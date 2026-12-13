import "server-only";

/**
 * The SandboxUsage ledger and the monthly wall (LIVE-DEMOS-PLAN §14.6, D19).
 *
 * Every Vercel Sandbox session DG starts is written here once it stops; the
 * wall reads the month's total before starting another. Shared by every
 * sandbox purpose (renders now, L2d cloud workspaces later), so one cap
 * covers all of them.
 */

import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { notifyOwnersInBackground } from "@/lib/infrastructure/email/owner-alerts";
import { consumeRateLimit } from "@/lib/infrastructure/rate-limiting/service";
import {
  SANDBOX_MONTHLY_CAP_USD,
  crossedSandboxAlerts,
  formatUsd,
  microToUsd,
  sandboxMonthStart,
  sandboxSessionCostUsd,
  sandboxWallAllows,
  usdToMicro,
  type SandboxSessionReport,
} from "../lib/sandbox-cost";
import { runningWorkspaceCostUsd } from "../lib/workspace-policy";

export type SandboxPurpose = "demo-render" | "render-base" | "demo-workspace" | "workspace-base";

export async function sandboxSpendThisMonthUsd(now = new Date()): Promise<number> {
  const total = await prisma.sandboxUsage.aggregate({
    _sum: { costMicroUsd: true },
    where: { at: { gte: sandboxMonthStart(now) } },
  });
  return microToUsd(total._sum.costMicroUsd ?? 0);
}

/** Cloud workspaces running right now, from each demo's settings (§14.6 layer 3: counted before they stop). */
export async function runningWorkspaces(): Promise<Array<{ demoId: string; startedAt: string | null; lastActivityAt: string | null; userId: string | null }>> {
  return prisma.$queryRaw<Array<{ demoId: string; startedAt: string | null; lastActivityAt: string | null; userId: string | null }>>`
    SELECT "contentId"::text AS "demoId",
           settings->'workspace'->>'startedAt' AS "startedAt",
           settings->'workspace'->>'lastActivityAt' AS "lastActivityAt",
           settings->'workspace'->>'userId' AS "userId"
    FROM "DemoPayload"
    WHERE settings->'workspace'->>'sessionId' IS NOT NULL`;
}

/** What running workspaces have cost so far (charged as fully busy; the ledger learns the truth at stop). */
export async function runningWorkspacesUsd(now = Date.now()): Promise<number> {
  const running = await runningWorkspaces();
  return running.reduce((sum, w) => sum + runningWorkspaceCostUsd({ startedAt: w.startedAt ?? undefined }, now), 0);
}

export interface SandboxWall {
  allowed: boolean;
  spentUsd: number;
  capUsd: number;
}

/** Check the wall before starting a session. A refusal emails the owner once a day while it holds. */
export async function checkSandboxWall(): Promise<SandboxWall> {
  const spentUsd = (await sandboxSpendThisMonthUsd()) + (await runningWorkspacesUsd().catch(() => 0));
  const allowed = sandboxWallAllows(spentUsd);
  if (!allowed) {
    const day = await consumeRateLimit({ key: "sandbox-wall-alert", limit: 1, windowSeconds: 86_400, quiet: true });
    if (day.ok) {
      notifyOwnersInBackground({
        kind: "sandbox_wall_reached",
        subject: "Sandbox spend reached this month's cap",
        heading: `Vercel Sandbox spend reached ${formatUsd(SANDBOX_MONTHLY_CAP_USD)} this month`,
        paragraphs: [
          `DG has spent about ${formatUsd(spentUsd)} on sandbox sessions since the 1st (UTC). New sessions are refused until next month (and running cloud workspaces are stopped); garden_demo_render falls back to the browser-free check.`,
          "You'll get this email at most once a day while the cap holds. The Live Demos page in the admin panel shows the month's sessions.",
        ],
      });
    }
  }
  return { allowed, spentUsd, capUsd: SANDBOX_MONTHLY_CAP_USD };
}

export interface RecordSandboxUsage extends SandboxSessionReport {
  purpose: SandboxPurpose;
  userId?: string;
  demoId?: string;
  estimated: boolean;
  outcome: "ok" | "failed";
}

/** Write one session to the ledger and email the owner if it crossed an alert line. Never throws. */
export async function recordSandboxUsage(entry: RecordSandboxUsage): Promise<void> {
  try {
    const costUsd = sandboxSessionCostUsd(entry);
    const before = await sandboxSpendThisMonthUsd();
    await prisma.sandboxUsage.create({
      data: {
        purpose: entry.purpose,
        userId: entry.userId ?? null,
        demoId: entry.demoId ?? null,
        durationMs: Math.round(entry.durationMs),
        memoryMb: Math.round(entry.memoryMb),
        vcpus: entry.vcpus,
        activeCpuMs: entry.activeCpuMs === undefined ? null : Math.round(entry.activeCpuMs),
        estimated: entry.estimated,
        costMicroUsd: usdToMicro(costUsd),
        outcome: entry.outcome,
      },
    });
    for (const fraction of crossedSandboxAlerts(before, before + costUsd)) {
      notifyOwnersInBackground({
        kind: "sandbox_spend_alert",
        subject: `Sandbox spend passed ${Math.round(fraction * 100)}% of this month's cap`,
        heading: `Vercel Sandbox spend passed ${Math.round(fraction * 100)}% of ${formatUsd(SANDBOX_MONTHLY_CAP_USD)}`,
        paragraphs: [
          `About ${formatUsd(before + costUsd)} spent since the 1st (UTC). At ${formatUsd(SANDBOX_MONTHLY_CAP_USD)} DG stops starting sandbox sessions until next month.`,
          "To stop sooner, switch sandbox rendering off on the Live Demos page of the admin panel.",
        ],
      });
    }
  } catch (error) {
    logger.error({
      layer: "external",
      event: "sandbox_usage:record_failed",
      summary: "couldn't write a sandbox session to the ledger",
      error,
    });
  }
}

export interface SandboxLedgerSummary {
  spentUsd: number;
  capUsd: number;
  sessions: number;
  recent: Array<{ at: string; purpose: string; durationMs: number; costUsd: number; outcome: string; estimated: boolean }>;
}

export async function sandboxLedgerSummary(): Promise<SandboxLedgerSummary> {
  const since = sandboxMonthStart(new Date());
  const [spentUsd, sessions, recent] = await Promise.all([
    sandboxSpendThisMonthUsd(),
    prisma.sandboxUsage.count({ where: { at: { gte: since } } }),
    prisma.sandboxUsage.findMany({ where: { at: { gte: since } }, orderBy: { at: "desc" }, take: 20 }),
  ]);
  return {
    spentUsd,
    capUsd: SANDBOX_MONTHLY_CAP_USD,
    sessions,
    recent: recent.map((r) => ({
      at: r.at.toISOString(),
      purpose: r.purpose,
      durationMs: r.durationMs,
      costUsd: microToUsd(r.costMicroUsd),
      outcome: r.outcome,
      estimated: r.estimated,
    })),
  };
}
