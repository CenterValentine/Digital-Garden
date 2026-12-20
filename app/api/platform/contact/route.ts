/**
 * POST /api/platform/contact  { topic, name, email, message, website }
 *
 * The thinketh.is contact form. Emails the shared inbox (contact@thinketh.is)
 * from the verified sending domain, with reply-to set to the visitor, so a
 * reply in the inbox goes straight back to them. `website` is a honeypot:
 * people never see it, bots fill it, and a filled one gets a fake success.
 */
import { NextRequest, NextResponse } from "next/server";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/infrastructure/rate-limiting";
import { sendEmail } from "@/lib/infrastructure/email";
import { CONTACT_EMAIL } from "@/components/platform/links";
import { contactTopic, hasErrors, stringField, validateContact } from "@/lib/domain/platform/forms";
import { clientIp } from "@/lib/domain/platform/request";

export async function POST(request: NextRequest) {
  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    // validated below
  }
  if (stringField(body, "website")) return NextResponse.json({ success: true });

  const input = {
    topic: stringField(body, "topic"),
    name: stringField(body, "name"),
    email: stringField(body, "email"),
    message: stringField(body, "message"),
  };
  const errors = validateContact(input);
  if (hasErrors(errors)) {
    return NextResponse.json({ success: false, error: { code: "INVALID", fields: errors } }, { status: 400 });
  }

  const limit = await consumeRateLimit({ key: `platform-contact-ip:${clientIp(request)}`, ...RATE_LIMITS.PLATFORM_CONTACT_PER_IP_HOUR });
  if (!limit.ok) {
    return NextResponse.json(
      { success: false, error: { code: "RATE_LIMITED", message: `Too many messages from here. Try again later, or write to ${CONTACT_EMAIL}.` } },
      { status: 429 },
    );
  }

  const topic = contactTopic(input.topic);
  const name = input.name.trim();
  const email = input.email.trim();
  const outcome = await sendEmail({
    to: CONTACT_EMAIL,
    subject: `[${topic.label}] from ${name || email}`,
    category: "owner_alert",
    kind: "platform_contact",
    replyTo: email,
    content: {
      preview: input.message.trim().slice(0, 120),
      heading: `${topic.label} — a message from thinketh.is`,
      paragraphs: [input.message.trim(), `— ${name || "(no name given)"}\n${email}`],
      footnote: "Sent from the contact form on thinketh.is. Reply to this email to answer them.",
    },
  });

  if (outcome.status !== "sent") {
    return NextResponse.json(
      { success: false, error: { code: "NOT_SENT", message: `We couldn't send that just now. Write to ${CONTACT_EMAIL} directly.` } },
      { status: 502 },
    );
  }
  return NextResponse.json({ success: true });
}
