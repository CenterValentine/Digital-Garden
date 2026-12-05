/**
 * Resend delivery webhook.
 *
 * POST /api/email/webhook — Svix-signed (RESEND_WEBHOOK_SECRET). Moves
 * EmailDelivery.status forward and suppresses addresses that hard-bounced
 * or complained. Configure in Resend → Webhooks with the events
 * email.delivered, email.bounced, email.complained.
 */

import { NextRequest, NextResponse } from "next/server";
import { Resend } from "resend";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { normalizeAddress } from "@/lib/infrastructure/email";

interface WebhookEvent {
  type: string;
  data?: { email_id?: string; to?: string[]; bounce?: { type?: string } };
}

export async function POST(request: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return NextResponse.json({ error: "webhook not configured" }, { status: 503 });
  }

  const payload = await request.text();
  let event: WebhookEvent;
  try {
    // verify() needs no API key; the client is only the SDK's entry point.
    event = new Resend("re_unused").webhooks.verify({
      payload,
      headers: {
        id: request.headers.get("svix-id") ?? "",
        timestamp: request.headers.get("svix-timestamp") ?? "",
        signature: request.headers.get("svix-signature") ?? "",
      },
      webhookSecret: secret,
    }) as WebhookEvent;
  } catch {
    return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  }

  const emailId = event.data?.email_id;
  const addresses = (event.data?.to ?? []).map(normalizeAddress);

  try {
    if (event.type === "email.delivered" && emailId) {
      // Only move forward from "sent" — a late "delivered" must not undo a bounce.
      await prisma.emailDelivery.updateMany({
        where: { providerMessageId: emailId, status: "sent" },
        data: { status: "delivered" },
      });
    } else if (event.type === "email.bounced") {
      // "Permanent" = the address does not exist. Transient bounces (full
      // mailbox, greylisting) are logged but do not suppress.
      const permanent = (event.data?.bounce?.type ?? "").toLowerCase() === "permanent";
      if (emailId) {
        await prisma.emailDelivery.updateMany({
          where: { providerMessageId: emailId },
          data: { status: "bounced", reason: permanent ? "permanent bounce" : "transient bounce" },
        });
      }
      if (permanent) {
        for (const address of addresses) {
          await prisma.emailSuppression.upsert({
            where: { address },
            create: { address, reason: "hard_bounce" },
            update: { reason: "hard_bounce" },
          });
        }
      }
    } else if (event.type === "email.complained") {
      if (emailId) {
        await prisma.emailDelivery.updateMany({
          where: { providerMessageId: emailId },
          data: { status: "complained" },
        });
      }
      for (const address of addresses) {
        // Never downgrade a hard_bounce to a complaint.
        const existing = await prisma.emailSuppression.findUnique({ where: { address } });
        if (existing?.reason === "hard_bounce") continue;
        await prisma.emailSuppression.upsert({
          where: { address },
          create: { address, reason: "complaint" },
          update: { reason: "complaint" },
        });
      }
    }
  } catch (error) {
    logger.error({
      layer: "external",
      event: "email_webhook:failed",
      summary: "could not apply a Resend webhook event",
      attrs: { type: event.type },
      error,
    });
    // 500 → Resend retries with backoff.
    return NextResponse.json({ error: "could not apply event" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
