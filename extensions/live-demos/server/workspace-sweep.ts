import "server-only";

/**
 * The cloud workspace's safety net (LIVE-DEMOS-PLAN §14.6 layers 4–5):
 *
 *  - `sweepWorkspaces` — the cron, every 10 minutes (GET: Vercel crons send
 *    GET). Pauses sessions idle for 5 min or running for 2 h, every session
 *    when the wall is reached or the switch is off, and sessions of demos that
 *    were deleted; then deletes the sandboxes (and snapshots) of demos that no
 *    longer exist.
 *  - `handleSpendWebhook` — Vercel Spend Management's webhook. It switches
 *    sandbox work OFF (renders and workspaces), stops what's running and
 *    emails the owner. Vercel's own "pause production" stays off: it would
 *    take DG and every demo offline.
 */

import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { notifyOwnersInBackground } from "@/lib/infrastructure/email/owner-alerts";
import { getPlatformSetting, setPlatformSetting } from "@/lib/domain/platform-settings/service";
import { deleteSandbox, listSandboxes, resolveSandboxAuth } from "./vercel-sandbox-api";
import { checkSandboxWall, runningWorkspaces } from "./sandbox-ledger";
import { stopWorkspace } from "./workspace";
import { demoIdOfWorkspace, readSpendAlert, SPEND_WEBHOOK_TRIP_PERCENT, workspaceStopReason } from "../lib/workspace-policy";
import { verifyVercelSignature } from "../lib/vercel-signature";

export interface SweepReport {
  stopped: Array<{ demoId: string; reason: string }>;
  deletedSandboxes: string[];
  errors: number;
}

export async function sweepWorkspaces(now = Date.now()): Promise<SweepReport> {
  const report: SweepReport = { stopped: [], deletedSandboxes: [], errors: 0 };
  const running = await runningWorkspaces();
  const switchedOn = await getPlatformSetting("liveDemos.sandboxWorkspace");
  const wall = running.length ? await checkSandboxWall() : { allowed: true };
  const live = running.length
    ? new Set(
        (
          await prisma.contentNode.findMany({
            where: { id: { in: running.map((r) => r.demoId) }, deletedAt: null },
            select: { id: true },
          })
        ).map((row) => row.id),
      )
    : new Set<string>();

  for (const workspace of running) {
    const reason = !live.has(workspace.demoId)
      ? "demo deleted"
      : !switchedOn
        ? "switched off"
        : !wall.allowed
          ? "monthly budget reached"
          : workspaceStopReason({ startedAt: workspace.startedAt ?? undefined, lastActivityAt: workspace.lastActivityAt ?? undefined }, now);
    if (!reason) continue;
    try {
      if (await stopWorkspace(workspace.demoId, reason)) report.stopped.push({ demoId: workspace.demoId, reason });
    } catch {
      report.errors += 1;
    }
  }

  // Sandboxes (and their snapshots) of demos that are gone or in the trash.
  const credentials = await resolveSandboxAuth().catch(() => null);
  if (credentials) {
    try {
      const sandboxes = await listSandboxes(credentials, "demo-");
      const ids = sandboxes.map((s) => demoIdOfWorkspace(s.name)).filter((id): id is string => Boolean(id));
      const alive = new Set(
        ids.length
          ? (await prisma.demoPayload.findMany({ where: { contentId: { in: ids }, content: { deletedAt: null } }, select: { contentId: true } })).map(
              (row) => row.contentId,
            )
          : [],
      );
      for (const sandbox of sandboxes) {
        const demoId = demoIdOfWorkspace(sandbox.name);
        if (!demoId || alive.has(demoId)) continue;
        try {
          await deleteSandbox(credentials, sandbox.name);
          report.deletedSandboxes.push(sandbox.name);
        } catch {
          report.errors += 1;
        }
      }
    } catch (error) {
      report.errors += 1;
      logger.warn({ layer: "external", event: "demo_workspace:list_failed", summary: "couldn't list workspace sandboxes", error });
    }
  }
  if (report.stopped.length || report.deletedSandboxes.length) {
    logger.info({
      layer: "external",
      event: "demo_workspace:swept",
      summary: `paused ${report.stopped.length} workspace(s), deleted ${report.deletedSandboxes.length} sandbox(es)`,
    });
  }
  return report;
}

export async function handleSpendWebhook(request: Request): Promise<Response> {
  const secret = process.env.DEMO_SPEND_WEBHOOK_SECRET ?? "";
  const raw = await request.text();
  if (!secret || !verifyVercelSignature(raw, request.headers.get("x-vercel-signature"), secret)) {
    return new Response("unauthorized", { status: 401 });
  }
  const alert = readSpendAlert(raw);
  if (!alert.trip) {
    logger.info({
      layer: "external",
      event: "demo_sandbox:spend_alert_below_trip",
      summary: `Vercel budget alert at ${alert.thresholdPercent}%; sandbox work stays on until ${SPEND_WEBHOOK_TRIP_PERCENT}%`,
      attrs: { thresholdPercent: alert.thresholdPercent, currentSpend: alert.currentSpend, budgetAmount: alert.budgetAmount },
    });
    return Response.json({ ok: true, tripped: false, thresholdPercent: alert.thresholdPercent });
  }
  await setPlatformSetting("liveDemos.sandboxWorkspace", false, null);
  await setPlatformSetting("liveDemos.sandboxRender", false, null);
  const running = await runningWorkspaces();
  for (const workspace of running) await stopWorkspace(workspace.demoId, "spend webhook");
  notifyOwnersInBackground({
    kind: "sandbox_spend_webhook",
    subject: "Vercel spend alert: sandbox work switched off",
    heading: "Vercel's spend alert fired, so DG switched sandbox work off",
    paragraphs: [
      `Vercel Spend Management reported ${alert.scopeName ? `"${alert.scopeName}" ` : ""}spending at its budget${alert.currentSpend !== null ? ` (about $${alert.currentSpend}${alert.budgetAmount !== null ? ` of $${alert.budgetAmount}` : ""})` : ""}. DG switched off sandbox rendering and cloud workspaces, and stopped ${running.length} running workspace(s).`,
      "Production and every published demo keep running. Switch sandbox work back on in Admin → Live Demos when you're ready.",
    ],
  });
  return Response.json({ ok: true, tripped: true, stopped: running.length });
}
