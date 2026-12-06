/**
 * Unsubscribe from one kind of email.
 *
 * GET  — the link in the email: shows a confirm button. It does NOT
 *        unsubscribe, because mail scanners follow links on their own.
 * POST — the confirm button, and RFC 8058 one-click from the mail client
 *        (List-Unsubscribe-Post). Applies immediately.
 *
 * The token is HMAC-signed (lib/infrastructure/email/links.ts), so no login
 * is needed and no one can unsubscribe someone else.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/database/client";
import { normalizeAddress, verifyUnsubscribe, type UnsubscribeTarget } from "@/lib/infrastructure/email";
import { setEmailKindPreference } from "@/lib/domain/notifications/email-preferences";

const KIND_LABELS: Record<string, string> = {
  "comment.mention": "@mention emails",
  "comment.reply": "comment reply emails",
  "dm.message": "direct message emails",
  "connection.invite": "connection invite emails",
  "connection.accepted": "invite accepted emails",
  "ai.notify": "AI notice emails",
  invite: "invitations to Digital Garden",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function page(title: string, body: string, status = 200): NextResponse {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;background:#f4f4f5;color:#18181b;margin:0;padding:48px 16px}main{max-width:440px;margin:0 auto;background:#fff;border-radius:8px;padding:28px}h1{font-size:20px;margin:0 0 12px}p{line-height:1.5}button{background:#2f6f4f;color:#fff;border:0;border-radius:6px;padding:10px 18px;font-size:15px;cursor:pointer}@media (prefers-color-scheme:dark){body{background:#18181b;color:#f4f4f5}main{background:#27272a}}</style></head>
<body><main>${body}</main></body></html>`;
  return new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8" } });
}

function describe(target: UnsubscribeTarget): string {
  return KIND_LABELS[target.kind] ?? "these emails";
}

function readTarget(request: NextRequest): UnsubscribeTarget | null {
  const token = request.nextUrl.searchParams.get("t");
  return token ? verifyUnsubscribe(token) : null;
}

export async function GET(request: NextRequest) {
  const target = readTarget(request);
  if (!target) {
    return page("Link not valid", "<h1>This link isn't valid</h1><p>It may have been copied incompletely.</p>", 400);
  }
  const action = escapeHtml(request.nextUrl.pathname + request.nextUrl.search);
  return page(
    "Unsubscribe",
    `<h1>Unsubscribe?</h1><p>You'll stop receiving ${escapeHtml(describe(target))} from Digital Garden.</p>
<form method="post" action="${action}"><button type="submit">Unsubscribe</button></form>`,
  );
}

export async function POST(request: NextRequest) {
  const target = readTarget(request);
  if (!target) {
    return page("Link not valid", "<h1>This link isn't valid</h1>", 400);
  }

  if (target.scope === "user") {
    await setEmailKindPreference(target.subject, target.kind, false);
  } else {
    const address = normalizeAddress(target.subject);
    const existing = await prisma.emailSuppression.findUnique({ where: { address } });
    if (!existing) {
      await prisma.emailSuppression.create({ data: { address, reason: "unsubscribe" } });
    }
  }

  return page(
    "Unsubscribed",
    `<h1>You're unsubscribed</h1><p>You won't receive ${escapeHtml(describe(target))} anymore.${
      target.scope === "user" ? " You can turn them back on in Digital Garden's notification settings." : ""
    }</p>`,
  );
}
