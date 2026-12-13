import { randomUUID } from "node:crypto";

import { logger } from "@/lib/core/logger";

import { isN8nOfflineStatus, N8nRequestError, N8nUnavailableError, readN8nConfig } from "../engines/n8n/client";

/**
 * Low-level n8n calls for account management. Server-only.
 *
 * Two kinds of caller, both verified against n8n 2.10.2 (spike 2026-12-12,
 * N8N-FOR-USERS-PLAN.md §0 step 0):
 *  - the OWNER key: `/api/v1/users` (create / list / delete a member). Used only
 *    to create and remove accounts; every other call uses the user's own key.
 *  - a MEMBER session: `/rest/login` then the cookie + `browser-id` header. The
 *    cookie only works with the browser-id it was issued for, so each session
 *    here generates its own and sends it every time.
 *
 * Never log a request body: they carry passwords. n8n's own error bodies don't
 * echo them, and `N8nRequestError` keeps only a short slice of the response.
 */

const TIMEOUT_MS = 20_000;

export interface N8nMemberSession {
  cookie: string;
  browserId: string;
}

/**
 * Headers that get a server-side call past whatever guards n8n at the moment:
 * Cloudflare Access (service token) until deploy day, then the Worker (a header
 * only the garden sends). Both are optional and sent whenever configured.
 */
function guardHeaders(): Record<string, string> {
  const config = readN8nConfig();
  const headers: Record<string, string> = {};
  if (config?.cfAccessClientId && config.cfAccessClientSecret) {
    headers["CF-Access-Client-Id"] = config.cfAccessClientId;
    headers["CF-Access-Client-Secret"] = config.cfAccessClientSecret;
  }
  const gate = process.env.N8N_GARDEN_GATE_SECRET?.trim();
  if (gate) headers["X-DG-Gate"] = gate;
  return headers;
}

interface RawResult {
  status: number;
  text: string;
  setCookie: string[];
}

async function rawCall(
  method: string,
  path: string,
  opts: {
    ownerKey?: boolean;
    session?: N8nMemberSession;
    browserId?: string;
    body?: unknown;
  } = {}
): Promise<RawResult> {
  const config = readN8nConfig();
  if (!config) {
    throw new Error("n8n is not configured (set N8N_BASE_URL and N8N_API_KEY).");
  }
  const headers: Record<string, string> = {
    ...guardHeaders(),
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (opts.ownerKey) headers["X-N8N-API-KEY"] = config.apiKey;
  const browserId = opts.session?.browserId ?? opts.browserId;
  if (browserId) headers["browser-id"] = browserId;
  if (opts.session) headers.Cookie = opts.session.cookie;

  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}${path}`, {
      method,
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    logger.error({
      layer: "route",
      event: "n8n_access:network_error",
      summary: `${method} ${path}`,
    });
    throw new N8nUnavailableError(`n8n request failed (network): ${method} ${path}`, null);
  }
  if (isN8nOfflineStatus(response.status)) {
    throw new N8nUnavailableError(`n8n unreachable (${response.status}) on ${method} ${path}`, response.status);
  }
  return {
    status: response.status,
    text: await response.text(),
    setCookie: response.headers.getSetCookie?.() ?? [],
  };
}

function ok(result: RawResult, method: string, path: string): RawResult {
  if (result.status >= 200 && result.status < 300) return result;
  logger.warn({
    layer: "route",
    event: "n8n_access:http_error",
    summary: `${result.status} on ${method} ${path}`,
    attrs: { status: result.status },
  });
  throw new N8nRequestError(
    `n8n ${result.status} on ${method} ${path}`,
    result.status,
    result.text.slice(0, 300)
  );
}

function json<T>(result: RawResult): T {
  const parsed = result.text ? (JSON.parse(result.text) as unknown) : {};
  // n8n wraps most REST answers as { data: ... }.
  return (parsed && typeof parsed === "object" && "data" in parsed
    ? (parsed as { data: T }).data
    : parsed) as T;
}

export function newBrowserId(): string {
  return randomUUID();
}

// ── Owner key: accounts ─────────────────────────────────────────────────────

/** n8n's id for the instance owner, needed as `inviterId` when accepting an invite. */
export async function n8nOwnerUserId(): Promise<string> {
  const path = "/api/v1/users?limit=250";
  const result = ok(await rawCall("GET", path, { ownerKey: true }), "GET", path);
  const body = JSON.parse(result.text) as { data?: Array<{ id: string; role?: string }> };
  const users = body.data ?? [];
  // The spike's list carried `role`; if a version omits it, the first user is the owner.
  const owner = users.find((u) => u.role === "global:owner") ?? users[0];
  if (!owner) throw new Error("n8n owner user not found");
  return owner.id;
}

export interface N8nCreatedMember {
  /** n8n's user id; also the `inviteeId` for accepting the invite. */
  id: string;
  inviteAcceptUrl?: string;
}

export async function n8nCreateMember(email: string): Promise<N8nCreatedMember> {
  const path = "/api/v1/users";
  const result = ok(
    await rawCall("POST", path, {
      ownerKey: true,
      body: [{ email, role: "global:member" }],
    }),
    "POST",
    path
  );
  const parsed = JSON.parse(result.text) as unknown;
  const first = Array.isArray(parsed) ? parsed[0] : null;
  const user = (first && typeof first === "object" && "user" in first
    ? (first as { user: { id: string; inviteAcceptUrl?: string } }).user
    : first) as { id?: string; inviteAcceptUrl?: string } | null;
  if (!user?.id) throw new Error("n8n did not return the new user's id");
  return { id: user.id, inviteAcceptUrl: user.inviteAcceptUrl };
}

/**
 * Remove a member. n8n deletes their flows with them unless `transferToUserId`
 * hands the work to someone else, so offboarding disables and only a deleted
 * garden account uses this.
 */
export async function n8nDeleteUser(userId: string, transferToUserId?: string): Promise<void> {
  const q = transferToUserId ? `?transferId=${encodeURIComponent(transferToUserId)}` : "";
  const path = `/api/v1/users/${encodeURIComponent(userId)}${q}`;
  const result = await rawCall("DELETE", path, { ownerKey: true });
  if (result.status === 404) return;
  ok(result, "DELETE", path);
}

// ── Member session ──────────────────────────────────────────────────────────

/** Finish the invite on the user's behalf: sets their password, no email needed. */
export async function n8nAcceptInvite(input: {
  inviteeId: string;
  inviterId: string;
  password: string;
  firstName: string;
  lastName: string;
}): Promise<void> {
  const path = `/rest/invitations/${encodeURIComponent(input.inviteeId)}/accept`;
  ok(
    await rawCall("POST", path, {
      browserId: newBrowserId(),
      body: {
        inviterId: input.inviterId,
        firstName: input.firstName,
        lastName: input.lastName,
        password: input.password,
      },
    }),
    "POST",
    path
  );
}

/** Sign in and keep the cookie with the browser id it is bound to. 5 tries/min per email. */
export async function n8nLogin(email: string, password: string): Promise<N8nMemberSession> {
  const browserId = newBrowserId();
  const path = "/rest/login";
  const result = ok(
    await rawCall("POST", path, {
      browserId,
      body: { emailOrLdapLoginId: email, password },
    }),
    "POST",
    path
  );
  const raw = result.setCookie.find((c) => c.startsWith("n8n-auth="));
  if (!raw) throw new Error("n8n login returned no session cookie");
  return { cookie: raw.split(";")[0], browserId };
}

export interface N8nApiKey {
  id: string;
  /** Shown once by n8n at creation. */
  rawApiKey: string;
  expiresAt: number | null;
}

/** Create a key with every scope a member may hold. `expiresInSec` keeps it short-lived. */
export async function n8nCreateApiKey(
  session: N8nMemberSession,
  label: string,
  expiresInSec: number
): Promise<N8nApiKey> {
  const scopesPath = "/rest/api-keys/scopes";
  const scopes = json<string[]>(
    ok(await rawCall("GET", scopesPath, { session }), "GET", scopesPath)
  );
  const path = "/rest/api-keys";
  const created = json<{ id: string; rawApiKey?: string; apiKey?: string; expiresAt?: number | null }>(
    ok(
      await rawCall("POST", path, {
        session,
        body: {
          label,
          scopes,
          expiresAt: Math.floor(Date.now() / 1000) + expiresInSec,
        },
      }),
      "POST",
      path
    )
  );
  const rawApiKey = created.rawApiKey ?? created.apiKey;
  if (!created.id || !rawApiKey) throw new Error("n8n did not return the new API key");
  return { id: created.id, rawApiKey, expiresAt: created.expiresAt ?? null };
}

/** Not exercised by the spike; confirmed by the build smoke. */
export async function n8nDeleteApiKey(session: N8nMemberSession, keyId: string): Promise<void> {
  const path = `/rest/api-keys/${encodeURIComponent(keyId)}`;
  const result = await rawCall("DELETE", path, { session });
  if (result.status === 404) return;
  ok(result, "DELETE", path);
}

/** Ends every session of that user (n8n hashes email + password into the cookie). */
export async function n8nChangePassword(
  session: N8nMemberSession,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const path = "/rest/me/password";
  ok(
    await rawCall("PATCH", path, { session, body: { currentPassword, newPassword } }),
    "PATCH",
    path
  );
}

/** A member's own-key call into the public API (their own workflows only). */
export async function n8nApiKeyIsValid(apiKey: string): Promise<boolean> {
  const config = readN8nConfig();
  if (!config) return false;
  const response = await fetch(`${config.baseUrl}/api/v1/workflows?limit=1`, {
    headers: { ...guardHeaders(), "X-N8N-API-KEY": apiKey, Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return response.status === 200;
}
