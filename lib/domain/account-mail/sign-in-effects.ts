/**
 * What happens after any successful sign-in or sign-up — one helper so the
 * password, sign-up and Google paths cannot drift apart.
 *
 * Runs inside the route handler (it sets the device cookie); every email is
 * sent after the response, and nothing here can fail the sign-in.
 */

import { after } from "next/server";
import { logger } from "@/lib/core/logger";
import { notifyOwners } from "@/lib/infrastructure/email";
import { claimPendingInvites } from "@/lib/domain/connections/invite-email";
import { recordSignInDevice } from "./devices";
import { sendNewDeviceEmail, sendVerificationEmail } from "./messages";

export interface SignedInUser {
  id: string;
  email: string;
  username: string;
  emailVerifiedAt: Date | null;
}

export async function runSignInEffects(input: {
  user: SignedInUser;
  isNewUser: boolean;
  method: "password" | "google";
  userAgent: string | null;
}): Promise<void> {
  const { user, isNewUser, method, userAgent } = input;
  try {
    const device = await recordSignInDevice(user.id, userAgent);

    after(async () => {
      if (isNewUser) {
        if (!user.emailVerifiedAt) await sendVerificationEmail(user);
        // Google sign-ups arrive verified: attach invitations waiting for this address.
        else await claimPendingInvites(user.id, user.email);
        await notifyOwners({
          kind: "new_user",
          subject: `New user: ${user.username}`,
          heading: "Someone signed up",
          paragraphs: [
            `Username: ${user.username}\nEmail: ${user.email}\nMethod: ${method === "google" ? "Google" : "email and password"}\nVerified: ${user.emailVerifiedAt ? "yes" : "not yet"}`,
          ],
          triggeredByUserId: user.id,
        });
      } else if (device.shouldAlert) {
        await sendNewDeviceEmail(user, userAgent, method === "google" ? "Google" : "Email and password");
      }
    });
  } catch (error) {
    logger.error({
      layer: "auth",
      event: "sign_in_effects:failed",
      summary: "device record / account email after sign-in failed (sign-in not affected)",
      attrs: { user_id: user.id, method },
      error,
    });
  }
}
