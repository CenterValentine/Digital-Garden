/**
 * POST /api/platform/waitlist  { name, email, plantingFor, note, website }
 *
 * thinketh.is early access (pricing mode `waitlist`). Stores the request and
 * tells the owners. Same answer for new and repeat addresses. `website` is a
 * honeypot.
 */
import { NextRequest, NextResponse } from "next/server";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/infrastructure/rate-limiting";
import { normalizeAddress, notifyOwnersInBackground } from "@/lib/infrastructure/email";
import { hasErrors, stringField, validateWaitlist } from "@/lib/domain/platform/forms";
import { addToWaitlist, normalizePlantingFor } from "@/lib/domain/platform/waitlist";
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
    name: stringField(body, "name"),
    email: stringField(body, "email"),
    plantingFor: stringField(body, "plantingFor"),
    note: stringField(body, "note"),
  };
  const errors = validateWaitlist(input);
  if (hasErrors(errors)) {
    return NextResponse.json({ success: false, error: { code: "INVALID", fields: errors } }, { status: 400 });
  }

  const limit = await consumeRateLimit({ key: `platform-waitlist-ip:${clientIp(request)}`, ...RATE_LIMITS.PLATFORM_WAITLIST_PER_IP_HOUR });
  if (!limit.ok) {
    return NextResponse.json(
      { success: false, error: { code: "RATE_LIMITED", message: "Too many requests from here. Try again later." } },
      { status: 429 },
    );
  }

  const entry = {
    email: normalizeAddress(input.email),
    name: input.name.trim(),
    plantingFor: normalizePlantingFor(input.plantingFor),
    note: input.note.trim(),
    at: new Date().toISOString(),
  };
  const outcome = await addToWaitlist(entry);
  if (!outcome.stored) {
    return NextResponse.json(
      { success: false, error: { code: "LIST_FULL", message: "The waitlist is full for now. Write to contact@thinketh.is and we'll add you by hand." } },
      { status: 503 },
    );
  }

  if (outcome.isNew) {
    notifyOwnersInBackground({
      kind: "platform_waitlist",
      subject: `Early access request: ${entry.email}`,
      heading: "Someone asked for a place on thinketh.is",
      paragraphs: [
        `${entry.name || "(no name)"} <${entry.email}>\nPlanting for: ${entry.plantingFor}${entry.note ? `\n\n${entry.note}` : ""}`,
        `${outcome.total} ${outcome.total === 1 ? "request" : "requests"} on the list.`,
      ],
    });
  }
  return NextResponse.json({ success: true });
}
