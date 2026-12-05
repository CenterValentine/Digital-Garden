/**
 * Owner alerts (OUTBOUND-EMAIL-PLAN.md 18–21).
 *
 * Sent to every user with role "owner". OWNER_ALERT_EMAIL is the fallback:
 * used when there is no owner, or when no owner send was accepted — so an
 * alert never vanishes because one inbox misbehaved. Never throws.
 */

import { after } from "next/server";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { sendEmail, normalizeAddress } from "./service";
import { appUrl } from "./links";

export interface OwnerAlert {
  /** Stable name, e.g. "new_user", "cron_failed", "feedback_filed", "rate_limit_tripped". */
  kind: string;
  subject: string;
  heading: string;
  paragraphs: string[];
  /** Defaults to the admin dashboard. */
  action?: { label: string; url: string };
  triggeredByUserId?: string;
}

export async function notifyOwners(alert: OwnerAlert): Promise<void> {
  try {
    const owners = await prisma.user.findMany({
      where: { role: "owner" },
      select: { id: true, email: true },
    });
    const content = {
      preview: alert.heading,
      heading: alert.heading,
      paragraphs: alert.paragraphs,
      action: alert.action ?? { label: "Open admin", url: appUrl("/admin") },
      footnote: "You get this because you are an owner of this Digital Garden.",
    };
    const subject = `[DG] ${alert.subject}`;

    let accepted = false;
    for (const owner of owners) {
      const outcome = await sendEmail({
        to: owner.email,
        subject,
        content,
        category: "owner_alert",
        kind: alert.kind,
        recipientUserId: owner.id,
        triggeredByUserId: alert.triggeredByUserId,
      });
      if (outcome.status === "sent") accepted = true;
    }

    const fallback = process.env.OWNER_ALERT_EMAIL?.trim();
    const ownerAddresses = new Set(owners.map((o) => normalizeAddress(o.email)));
    if (!accepted && fallback && !ownerAddresses.has(normalizeAddress(fallback))) {
      await sendEmail({
        to: fallback,
        subject,
        content,
        category: "owner_alert",
        kind: alert.kind,
        triggeredByUserId: alert.triggeredByUserId,
      });
    }
  } catch (error) {
    logger.error({
      layer: "admin",
      event: "owner_alert:failed",
      summary: "could not send an owner alert",
      attrs: { kind: alert.kind },
      error,
    });
  }
}

/**
 * Run a scheduled job; if it throws, tell the owners (OUTBOUND-EMAIL-PLAN.md
 * #19) and answer 500. Jobs run daily, so this alerts at most once a day per
 * job. NOTE: it cannot see a job that never starts (a 405 before the handler).
 */
export async function runCronJob(name: string, job: () => Promise<Response>): Promise<Response> {
  try {
    return await job();
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    logger.error({ layer: "route", event: "cron_job:failed", summary: `${name} failed`, error });
    await notifyOwners({
      kind: "cron_failed",
      subject: `Scheduled job failed: ${name}`,
      heading: `The ${name} job failed`,
      paragraphs: [
        `Time: ${new Date().toUTCString()}\nError: ${message.slice(0, 400)}`,
        "The job runs again at its next scheduled time. Check the Vercel logs for the full trace.",
      ],
    });
    return Response.json({ success: false, error: { code: "JOB_FAILED", message: `${name} failed` } }, { status: 500 });
  }
}

/**
 * Send after the response when inside a request, so the alert never slows
 * or breaks the user's action. Outside a request scope (scripts), await it.
 */
export function notifyOwnersInBackground(alert: OwnerAlert): void {
  try {
    after(() => notifyOwners(alert));
  } catch {
    void notifyOwners(alert);
  }
}
