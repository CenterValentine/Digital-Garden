/**
 * Builds the URL that enters n8n through the gate for the signed-in user:
 * `https://n8n.<the page's own garden domain>/__dg/enter#t=<ticket>`.
 *
 * The ticket travels in the URL FRAGMENT, which browsers never send to a
 * server or put in a Referer, so it can't land in access logs. The Worker's
 * entry page reads it from `location.hash` and posts it.
 */
import { ensureN8nAccount, roleMayUseN8n, roleSignsInManually } from "./account";
import { n8nOriginForGardenHost } from "./hosts";
import { issueN8nTicket, safeN8nNext } from "./ticket";

export class N8nEntryError extends Error {
  constructor(message: string, readonly code: "not_member" | "no_frame_host") {
    super(message);
    this.name = "N8nEntryError";
  }
}

/** The garden host the browser used (Vercel sets x-forwarded-host). */
export function requestGardenHost(headers: Headers): string {
  return (headers.get("x-forwarded-host") ?? headers.get("host") ?? "").split(",")[0].trim();
}

export async function buildN8nEntryUrl(input: {
  userId: string;
  role: string;
  gardenHost: string;
  next?: string | null;
}): Promise<{ enterUrl: string; managed: boolean }> {
  if (!roleMayUseN8n(input.role)) {
    throw new N8nEntryError("n8n Flows are available to members. Ask the owner for access.", "not_member");
  }
  const n8nOrigin = n8nOriginForGardenHost(input.gardenHost);
  if (!n8nOrigin) {
    throw new N8nEntryError("This address has no n8n editor; open the garden on thinketh.is.", "no_frame_host");
  }
  let cred: { email: string; password: string } | undefined;
  if (!roleSignsInManually(input.role)) {
    const { account, secrets } = await ensureN8nAccount(input.userId);
    cred = { email: account.n8nEmail, password: secrets.password };
  }
  const ticket = await issueN8nTicket({
    userId: input.userId,
    role: input.role,
    n8nOrigin,
    next: safeN8nNext(input.next),
    cred,
  });
  return {
    enterUrl: `${n8nOrigin}/__dg/enter#t=${encodeURIComponent(ticket)}`,
    managed: Boolean(cred),
  };
}
