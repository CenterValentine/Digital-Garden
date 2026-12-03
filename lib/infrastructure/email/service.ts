/**
 * Outbound email through Resend.
 *
 * Every caller goes through sendEmail(); nothing else imports the Resend SDK.
 * Order of checks: configured? → suppressed? → already sent (eventId)? →
 * send → log. Every attempt, skips included, becomes one EmailDelivery row.
 *
 * Never throws for a delivery problem: it returns an EmailSendOutcome that
 * says what actually happened ("tools report real outcomes").
 */

import { randomUUID } from "node:crypto";
import { Resend } from "resend";
import { logger } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { readEmailConfig, readResendApiKey } from "./config";
import { renderEmail } from "./template";
import type {
  EmailCategory,
  EmailFailureKind,
  EmailMessage,
  EmailSendOutcome,
} from "./types";

let cachedClient: { apiKey: string; client: Resend } | null = null;

function getClient(apiKey: string): Resend {
  if (!cachedClient || cachedClient.apiKey !== apiKey) {
    cachedClient = { apiKey, client: new Resend(apiKey) };
  }
  return cachedClient.client;
}

const FAILURE_KIND_BY_CODE: Record<string, EmailFailureKind> = {
  missing_api_key: "config",
  invalid_api_key: "config",
  restricted_api_key: "config",
  invalid_from_address: "config",
  invalid_access: "config",
  invalid_region: "config",
  validation_error: "rejected",
  missing_required_field: "rejected",
  invalid_parameter: "rejected",
  invalid_attachment: "rejected",
  daily_quota_exceeded: "quota",
  monthly_quota_exceeded: "quota",
  rate_limit_exceeded: "transient",
  concurrent_idempotent_requests: "transient",
  internal_server_error: "transient",
  application_error: "transient",
};

/**
 * Resend returns validation_error both for a malformed message (rejected)
 * and for an UNVERIFIED from-domain (our setup — config). Only the message
 * text tells them apart, e.g. "The notify.example.org domain is not
 * verified. Please, add and verify your domain…" (observed 2026-12-03).
 */
const UNVERIFIED_DOMAIN = /domain is not verified|verify your domain/i;

export function classifySendError(code: string, message = ""): EmailFailureKind {
  if (code === "validation_error" && UNVERIFIED_DOMAIN.test(message)) return "config";
  return FAILURE_KIND_BY_CODE[code] ?? "unknown";
}

export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

/**
 * hard_bounce blocks every category (the address does not exist — mailing
 * it again only hurts the domain). complaint / unsubscribe block everything
 * except account mail: a password reset the user asked for must still arrive.
 */
async function suppressionReason(address: string, category: EmailCategory): Promise<string | null> {
  const row = await prisma.emailSuppression.findUnique({ where: { address } });
  if (!row) return null;
  if (row.reason !== "hard_bounce" && category === "account") return null;
  return `This address is suppressed (${row.reason.replace("_", " ")}), so nothing was sent.`;
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

interface DeliveryRow {
  status: "skipped" | "failed" | "sent";
  failureKind?: string;
  providerCode?: string;
  reason?: string;
  providerMessageId?: string;
}

async function writeDelivery(message: EmailMessage, address: string, row: DeliveryRow, claimedId: string | null) {
  const data = {
    status: row.status,
    failureKind: row.failureKind ?? null,
    providerCode: row.providerCode ?? null,
    reason: row.reason ? row.reason.slice(0, 500) : null,
    providerMessageId: row.providerMessageId ?? null,
  };
  try {
    if (claimedId) {
      await prisma.emailDelivery.update({ where: { id: claimedId }, data });
    } else {
      await prisma.emailDelivery.create({
        data: {
          ...data,
          category: message.category,
          kind: message.kind,
          toAddress: address,
          recipientUserId: message.recipientUserId ?? null,
          triggeredByUserId: message.triggeredByUserId ?? null,
          eventId: message.eventId ?? null,
        },
      });
    }
  } catch (error) {
    // The send already happened (or was decided); a lost log row must not
    // turn it into an error for the caller.
    logger.error({
      layer: "external",
      event: "email_delivery_log:failed",
      summary: "could not write the EmailDelivery row",
      attrs: { kind: message.kind, status: row.status },
      error,
    });
  }
}

/**
 * Notification sends claim their (eventId, address) slot BEFORE calling the
 * provider, so two dispatchers racing on the same event send once.
 * Returns the claimed row id, or null when another dispatch got there first.
 */
async function claimEventSlot(message: EmailMessage, address: string): Promise<string | null | "duplicate"> {
  if (!message.eventId) return null;
  try {
    const row = await prisma.emailDelivery.create({
      data: {
        category: message.category,
        kind: message.kind,
        toAddress: address,
        recipientUserId: message.recipientUserId ?? null,
        triggeredByUserId: message.triggeredByUserId ?? null,
        eventId: message.eventId,
        status: "skipped",
        reason: "sending",
      },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    if (isUniqueViolation(error)) return "duplicate";
    throw error;
  }
}

export async function sendEmail(message: EmailMessage): Promise<EmailSendOutcome> {
  const address = normalizeAddress(message.to);
  const config = readEmailConfig();
  const apiKey = readResendApiKey();
  const from = message.from ?? config.from;

  if (!apiKey || !from) {
    const reason = !apiKey
      ? "RESEND_API_KEY is not set in this environment, so nothing was sent."
      : "EMAIL_FROM is not set in this environment, so nothing was sent.";
    logger.info({ layer: "external", event: "email_send:skipped", summary: reason, attrs: { kind: message.kind } });
    await writeDelivery(message, address, { status: "skipped", reason }, null);
    return { status: "skipped", reason };
  }

  const suppressed = await suppressionReason(address, message.category);
  if (suppressed) {
    await writeDelivery(message, address, { status: "skipped", reason: suppressed }, null);
    return { status: "skipped", reason: suppressed };
  }

  const claimed = await claimEventSlot(message, address);
  if (claimed === "duplicate") {
    return { status: "skipped", reason: "This notification was already emailed." };
  }

  const { html, text } = await renderEmail(message.content);
  const headers: Record<string, string> = {
    // A unique id per message stops Gmail threading same-subject mail into
    // one conversation. Threaded, Gmail folds every part a message shares
    // with an earlier one behind "•••" — for a resent "Confirm your email"
    // that is the whole body, button included. Every message we send stands
    // alone (resets, alerts, notifications), so none should ever thread.
    // Resend documents this header for exactly this purpose.
    "X-Entity-Ref-ID": randomUUID(),
  };
  if (message.content.unsubscribeUrl) {
    // RFC 8058 one-click unsubscribe (required by Gmail/Yahoo for bulk senders).
    headers["List-Unsubscribe"] = `<${message.content.unsubscribeUrl}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }

  try {
    const { data, error } = await getClient(apiKey).emails.send(
      {
        from,
        to: address,
        subject: message.subject,
        html,
        text,
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
        headers,
        tags: [
          { name: "category", value: message.category },
          { name: "kind", value: message.kind.replace(/[^a-zA-Z0-9_-]/g, "_") },
        ],
      },
      message.idempotencyKey ? { idempotencyKey: message.idempotencyKey } : undefined,
    );

    if (error) {
      const failureKind = classifySendError(error.name, error.message);
      logger.warn({
        layer: "external",
        event: "email_send:failed",
        summary: `Resend refused the message (${error.name})`,
        attrs: { providerCode: error.name, failureKind, kind: message.kind },
      });
      await writeDelivery(
        message,
        address,
        { status: "failed", failureKind, providerCode: error.name, reason: error.message },
        typeof claimed === "string" ? claimed : null,
      );
      return { status: "failed", failureKind, providerCode: error.name, reason: error.message };
    }

    logger.info({
      layer: "external",
      event: "email_send:completed",
      summary: "Resend accepted the message",
      attrs: { messageId: data?.id ?? "", kind: message.kind },
    });
    await writeDelivery(
      message,
      address,
      { status: "sent", providerMessageId: data?.id },
      typeof claimed === "string" ? claimed : null,
    );
    return { status: "sent", messageId: data?.id };
  } catch (err) {
    // Network failure or an SDK throw — the provider never answered.
    logger.error({ layer: "external", event: "email_send:failed", summary: "Could not reach Resend", error: err });
    const reason = "Could not reach the email provider. Try again in a moment.";
    await writeDelivery(
      message,
      address,
      { status: "failed", failureKind: "transient", reason },
      typeof claimed === "string" ? claimed : null,
    );
    return { status: "failed", failureKind: "transient", reason };
  }
}
