/**
 * Email as a second channel for in-app notifications (OUTBOUND-EMAIL-PLAN.md
 * 7–10, 13).
 *
 * publishEvent() may run inside the caller's transaction, so it never sends.
 * It queues (eventId, userId) with after(); the dispatcher runs once the
 * response is out, RE-READS the event (missing → the transaction rolled
 * back → skip) and checks, in order: the kind emails at all → recipient is
 * verified → recipient wants this kind by email → per-recipient hourly cap.
 * sendEmail then applies suppression and dedupes on (eventId, address).
 */

import { after } from "next/server";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { consumeRateLimit } from "@/lib/infrastructure/rate-limiting";
import { appUrl, sendEmail, unsubscribeUrl, type EmailContent } from "@/lib/infrastructure/email";
import { isEmailableKind, wantsEmailFor, type EmailableKind } from "./email-preferences";

/** Notification emails per recipient per hour. A trip also raises the owner abuse alert. */
const NOTIFICATION_EMAILS_PER_HOUR = { limit: 30, windowSeconds: 3_600 };

export function queueNotificationEmail(eventId: string, userId: string, kind: string): void {
  if (!isEmailableKind(kind)) return;
  try {
    after(() => dispatchNotificationEmail(eventId, userId));
  } catch {
    // Outside a request scope (scripts, workflow engine): send without waiting.
    void dispatchNotificationEmail(eventId, userId);
  }
}

type Payload = Record<string, unknown>;

function str(payload: Payload, key: string): string {
  const value = payload[key];
  return typeof value === "string" ? value : "";
}

interface Composed {
  subject: string;
  content: Omit<EmailContent, "unsubscribeUrl">;
}

function compose(kind: EmailableKind, payload: Payload, actorLabel: string | null): Composed {
  switch (kind) {
    case "comment.mention":
    case "comment.reply": {
      const who = str(payload, "actorUsername") || "Someone";
      const where = str(payload, "contentTitle") || "a note";
      const mention = kind === "comment.mention";
      return {
        subject: mention ? `${who} mentioned you in "${where}"` : `${who} replied in "${where}"`,
        content: {
          preview: str(payload, "preview"),
          heading: mention ? `${who} mentioned you` : `${who} replied to a thread you're in`,
          paragraphs: [`On "${where}":`, `“${str(payload, "preview")}”`],
          action: { label: "Open the comment", url: appUrl(`/content?content=${encodeURIComponent(str(payload, "contentId"))}`) },
        },
      };
    }
    case "dm.message": {
      const who = str(payload, "senderUsername") || "Someone";
      return {
        subject: `New message from ${who}`,
        content: {
          preview: str(payload, "preview"),
          heading: `${who} sent you a message`,
          paragraphs: [`“${str(payload, "preview")}”`, "You'll get one email per conversation until you read it."],
          action: { label: "Reply", url: appUrl("/inbox") },
        },
      };
    }
    case "connection.invite": {
      const who = str(payload, "inviterUsername") || "Someone";
      const note = str(payload, "message");
      return {
        subject: `${who} wants to connect on Digital Garden`,
        content: {
          preview: note || `${who} sent you a connection request.`,
          heading: `${who} wants to connect`,
          paragraphs: note ? [`They wrote: “${note}”`] : [`${who} sent you a connection request.`],
          action: { label: "Review the request", url: appUrl("/inbox") },
        },
      };
    }
    case "connection.accepted": {
      const who = str(payload, "accepterUsername") || "Someone";
      return {
        subject: `${who} accepted your invite`,
        content: {
          preview: `You and ${who} are now connected.`,
          heading: `${who} accepted your invite`,
          paragraphs: [`You and ${who} are now connected on Digital Garden.`],
          action: { label: "Open Digital Garden", url: appUrl("/inbox") },
        },
      };
    }
    case "ai.notify": {
      return {
        subject: str(payload, "title") || "A notice from your assistant",
        content: {
          preview: str(payload, "body").slice(0, 120),
          heading: str(payload, "title") || "A notice from your assistant",
          paragraphs: [str(payload, "body"), actorLabel ? `From: ${actorLabel}` : ""].filter(Boolean),
          action: { label: "Open your inbox", url: appUrl("/inbox") },
        },
      };
    }
  }
}

export async function dispatchNotificationEmail(eventId: string, userId: string): Promise<void> {
  try {
    const event = await prisma.activityEvent.findUnique({
      where: { id: eventId },
      select: { kind: true, payload: true, actorUserId: true, actorLabel: true },
    });
    if (!event || !isEmailableKind(event.kind)) return;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, settings: true, emailVerifiedAt: true },
    });
    if (!user || !user.emailVerifiedAt) return;
    if (!wantsEmailFor(user.settings, event.kind)) return;

    const limit = await consumeRateLimit({ key: `notify-email:${user.id}`, ...NOTIFICATION_EMAILS_PER_HOUR });
    if (!limit.ok) return;

    const payload = (typeof event.payload === "object" && event.payload !== null ? event.payload : {}) as Payload;
    const composed = compose(event.kind, payload, event.actorLabel);
    await sendEmail({
      to: user.email,
      subject: composed.subject.slice(0, 200),
      category: "notification",
      kind: event.kind,
      recipientUserId: user.id,
      triggeredByUserId: event.actorUserId ?? undefined,
      eventId,
      content: {
        ...composed.content,
        unsubscribeUrl: unsubscribeUrl({ scope: "user", subject: user.id, kind: event.kind }),
      },
    });
  } catch (error) {
    logger.error({
      layer: "content",
      event: "notification_email:failed",
      summary: "could not dispatch a notification email",
      attrs: { event_id: eventId },
      error,
    });
  }
}
