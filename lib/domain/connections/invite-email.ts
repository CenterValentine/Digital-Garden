/**
 * Invitations that reach people who are not DG users yet
 * (OUTBOUND-EMAIL-PLAN.md #6) — the one place DG emails strangers.
 *
 * Guards, in order: the inviter's address is verified (an unverified
 * account sends nothing), the identifier is an email address, the address
 * has had no invitation email in the last 7 days from ANY inviter, and
 * sendEmail's suppression list (unsubscribed / bounced / complained).
 * The inviter's own hourly/daily invite limits apply upstream.
 *
 * When that person later verifies the address, claimPendingInvites()
 * attaches the waiting invites so they appear in their inbox.
 */

import { prisma } from "@/lib/database/client";
import { isValidEmail } from "@/lib/infrastructure/auth/types";
import { appUrl, normalizeAddress, sendEmail, unsubscribeUrl } from "@/lib/infrastructure/email";
import { publishEvent } from "@/lib/domain/notifications";
import { consumeRateLimit } from "@/lib/infrastructure/rate-limiting";

const PER_ADDRESS_WINDOW_SECONDS = 7 * 24 * 60 * 60;
const KIND = "connection_invite_external";

export async function sendExternalInviteEmail(input: {
  inviterId: string;
  inviterUsername: string;
  identifier: string;
  message?: string;
}): Promise<void> {
  if (!isValidEmail(input.identifier)) return;
  const address = normalizeAddress(input.identifier);

  const inviter = await prisma.user.findUnique({ where: { id: input.inviterId }, select: { emailVerifiedAt: true } });
  if (!inviter?.emailVerifiedAt) return;

  // Atomic claim: an upsert-increment, so two invites racing to the same
  // address send once (a delivery-log lookup let both through — smoke, 2026-12-03).
  const slot = await consumeRateLimit({
    key: `invite-email:${address}`,
    limit: 1,
    windowSeconds: PER_ADDRESS_WINDOW_SECONDS,
    quiet: true,
  });
  if (!slot.ok) return;

  await sendEmail({
    to: address,
    subject: `${input.inviterUsername} invited you to Digital Garden`,
    category: "invite",
    kind: KIND,
    triggeredByUserId: input.inviterId,
    content: {
      preview: input.message || `${input.inviterUsername} would like to connect with you.`,
      heading: `${input.inviterUsername} invited you to Digital Garden`,
      paragraphs: [
        `${input.inviterUsername} would like to connect with you on Digital Garden, a place for notes, databases and shared work.`,
        ...(input.message ? [`They wrote: “${input.message}”`] : []),
        "Sign up with this email address and the invitation will be waiting in your inbox.",
      ],
      action: { label: "Accept and sign up", url: appUrl("/sign-up") },
      footnote: "You received this because someone typed your address. If you don't know them, ignore this email — we won't send another invitation to this address for at least a week.",
      unsubscribeUrl: unsubscribeUrl({ scope: "address", subject: address, kind: "invite" }),
    },
  });
}

/**
 * Attach still-pending invites addressed to `email` to the user who just
 * proved they own it, and notify them. Call only once the address is
 * verified — otherwise anyone could sign up as someone else to read their invites.
 */
export async function claimPendingInvites(userId: string, email: string): Promise<number> {
  const address = normalizeAddress(email);
  const pending = await prisma.connectionInvite.findMany({
    where: {
      inviteeIdentifier: address,
      inviteeUserId: null,
      status: "pending",
      expiresAt: { gt: new Date() },
      inviterId: { not: userId },
    },
    select: { id: true, inviterId: true, message: true, inviter: { select: { username: true } } },
  });

  let claimed = 0;
  for (const invite of pending) {
    const updated = await prisma.connectionInvite.updateMany({
      where: { id: invite.id, inviteeUserId: null },
      data: { inviteeUserId: userId },
    });
    if (updated.count !== 1) continue;
    claimed += 1;
    await publishEvent(prisma, {
      kind: "connection.invite",
      actorType: "user",
      actorUserId: invite.inviterId,
      payload: {
        inviteId: invite.id,
        inviterUsername: invite.inviter.username,
        ...(invite.message ? { message: invite.message } : {}),
      },
      subjectType: "connectionInvite", // = CONNECTION_INVITE_SUBJECT (not imported: service.ts imports this file)
      subjectId: invite.id,
      recipients: [{ userId }],
    });
  }
  return claimed;
}
