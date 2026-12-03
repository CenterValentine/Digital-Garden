/**
 * Email configuration is read from the environment on every call so a
 * missing key is a SETTING, not a crash: an environment without
 * RESEND_API_KEY (Vercel preview deployments, a fresh checkout) skips sends
 * and says so, instead of emailing real people from a test branch.
 */

import type { EmailConfig } from "./types";

export function readEmailConfig(): EmailConfig {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  const from = process.env.EMAIL_FROM?.trim() ?? "";
  const apiKeyPresent = apiKey.length > 0;
  return {
    configured: apiKeyPresent && from.length > 0,
    apiKeyPresent,
    from: from.length > 0 ? from : null,
  };
}

/** Server-only accessor; never return this value to a client. */
export function readResendApiKey(): string | null {
  const apiKey = process.env.RESEND_API_KEY?.trim() ?? "";
  return apiKey.length > 0 ? apiKey : null;
}
