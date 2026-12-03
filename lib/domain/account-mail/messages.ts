/**
 * Account emails (OUTBOUND-EMAIL-PLAN.md 1–5). These ignore notification
 * settings: a user cannot turn off a password reset or a security notice.
 */

import { appUrl, sendEmail, type EmailSendOutcome } from "@/lib/infrastructure/email";
import { issueAuthToken } from "./tokens";
import { describeUserAgent } from "./devices";

interface Recipient {
  id: string;
  email: string;
  username?: string | null;
}

function greeting(user: Recipient): string {
  return user.username ? `Hi ${user.username},` : "Hi,";
}

const SECURITY_FOOTNOTE =
  "If this wasn't you, change your password (Settings → Account) and sign out other sessions.";

// 2 ─ Verify your email
export async function sendVerificationEmail(user: Recipient, triggeredByUserId?: string): Promise<EmailSendOutcome> {
  const token = await issueAuthToken(user.id, "email_verify");
  return sendEmail({
    to: user.email,
    subject: "Confirm your email for Digital Garden",
    category: "account",
    kind: "email_verify",
    recipientUserId: user.id,
    triggeredByUserId: triggeredByUserId ?? user.id,
    content: {
      preview: "One click to confirm this is your address.",
      heading: "Confirm your email",
      paragraphs: [
        greeting(user),
        "Confirm this address so Digital Garden can send you notifications and let you invite people.",
      ],
      action: { label: "Confirm email", url: appUrl(`/api/auth/verify-email?token=${encodeURIComponent(token)}`) },
      footnote: "This link expires in 48 hours. If you didn't create a Digital Garden account, ignore this email.",
    },
  });
}

// 1 ─ Password reset
export async function sendPasswordResetEmail(user: Recipient & { hasPassword: boolean }): Promise<EmailSendOutcome> {
  if (!user.hasPassword) {
    // Google-only account: there is no password to reset. Say so rather than
    // silently doing nothing, so the person isn't left waiting.
    return sendEmail({
      to: user.email,
      subject: "Signing in to Digital Garden",
      category: "account",
      kind: "password_reset_google",
      recipientUserId: user.id,
      content: {
        preview: "Your account signs in with Google.",
        heading: "Your account uses Google sign-in",
        paragraphs: [
          greeting(user),
          "Someone asked to reset the password for this address, but this account has no password — it signs in with Google.",
        ],
        action: { label: "Sign in with Google", url: appUrl("/sign-in") },
        footnote: "If you didn't ask for this, you can ignore this email.",
      },
    });
  }

  const token = await issueAuthToken(user.id, "password_reset");
  return sendEmail({
    to: user.email,
    subject: "Reset your Digital Garden password",
    category: "account",
    kind: "password_reset",
    recipientUserId: user.id,
    content: {
      preview: "Choose a new password.",
      heading: "Reset your password",
      paragraphs: [greeting(user), "Use the button below to choose a new password. Every other session will be signed out."],
      action: { label: "Choose a new password", url: appUrl(`/reset-password?token=${encodeURIComponent(token)}`) },
      footnote: "This link expires in 1 hour and works once. If you didn't ask for a reset, ignore this email — your password stays the same.",
    },
  });
}

// 3 ─ New sign-in from a new device
export async function sendNewDeviceEmail(user: Recipient, userAgent: string | null, method: string): Promise<EmailSendOutcome> {
  const when = new Date().toUTCString();
  return sendEmail({
    to: user.email,
    subject: "New sign-in to your Digital Garden account",
    category: "account",
    kind: "new_device_sign_in",
    recipientUserId: user.id,
    triggeredByUserId: user.id,
    content: {
      preview: `Signed in from ${describeUserAgent(userAgent)}.`,
      heading: "New sign-in",
      paragraphs: [
        greeting(user),
        `Your account was just signed in to from a browser we haven't seen before.\n\nBrowser: ${describeUserAgent(userAgent)}\nMethod: ${method}\nTime: ${when}`,
      ],
      footnote: SECURITY_FOOTNOTE,
    },
  });
}

// 4 ─ New app connected
export async function sendAppConnectedEmail(user: Recipient, appName: string, how: "oauth" | "token"): Promise<EmailSendOutcome> {
  return sendEmail({
    to: user.email,
    subject: `${appName} can now access your Digital Garden`,
    category: "account",
    kind: "app_connected",
    recipientUserId: user.id,
    triggeredByUserId: user.id,
    content: {
      preview: `${appName} was connected to your garden.`,
      heading: "A new app is connected",
      paragraphs: [
        greeting(user),
        how === "oauth"
          ? `You approved "${appName}" to read and change your garden through MCP.`
          : `A personal access token named "${appName}" was created for your garden.`,
        "Apps and tokens can be revoked at any time.",
      ],
      action: { label: "Review connected apps", url: appUrl("/settings/mcp") },
      footnote: SECURITY_FOOTNOTE,
    },
  });
}

// 5 ─ Role changed
export async function sendRoleChangedEmail(user: Recipient, fromRole: string, toRole: string, byUserId: string): Promise<EmailSendOutcome> {
  return sendEmail({
    to: user.email,
    subject: "Your Digital Garden role changed",
    category: "account",
    kind: "role_changed",
    recipientUserId: user.id,
    triggeredByUserId: byUserId,
    content: {
      preview: `Your role is now ${toRole}.`,
      heading: "Your role changed",
      paragraphs: [greeting(user), `An administrator changed your role from ${fromRole} to ${toRole}.`],
      action: { label: "Open Digital Garden", url: appUrl("/content") },
    },
  });
}

// 5 ─ Account deleted (sent with an address captured BEFORE the delete)
export async function sendAccountDeletedEmail(user: Recipient, byUserId: string): Promise<EmailSendOutcome> {
  return sendEmail({
    to: user.email,
    subject: "Your Digital Garden account was deleted",
    category: "account",
    kind: "account_deleted",
    recipientUserId: user.id,
    triggeredByUserId: byUserId,
    content: {
      preview: "Your account and its content were removed.",
      heading: "Your account was deleted",
      paragraphs: [
        greeting(user),
        "An administrator deleted your Digital Garden account and the content it owned. You won't receive further email from us about it.",
      ],
    },
  });
}
