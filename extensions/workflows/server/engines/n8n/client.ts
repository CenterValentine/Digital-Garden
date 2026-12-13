import { logger } from "@/lib/core/logger";

import type {
  N8nExecutionSummary,
  N8nWorkflow,
  N8nWorkflowSummary,
} from "./types";

/**
 * n8n REST client (public API v1). Server-only. Authenticates with the n8n
 * API key AND, because the n8n instance sits behind Cloudflare Access, a CF
 * Access service token. All four values come from env; the client reports
 * "not configured" (rather than throwing) when the key vars are absent so the
 * engine can be listed-but-disabled until the box is wired up.
 *
 * Env:
 *   N8N_BASE_URL             e.g. https://n8n.davidvalentine.org
 *   N8N_API_KEY              Settings → n8n API → Create API key
 *   CF_ACCESS_CLIENT_ID      Cloudflare Access service token (optional if no Access)
 *   CF_ACCESS_CLIENT_SECRET
 */

export interface N8nClientConfig {
  baseUrl: string;
  apiKey: string;
  cfAccessClientId?: string;
  cfAccessClientSecret?: string;
}

const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Whose n8n key a call uses. Omitted = the instance owner key (`N8N_API_KEY`).
 * A member's flows are created and edited with THEIR key (n8n then keeps them in
 * that member's own space); resolve it with `n8nAuthFor` (n8n-access/client-for.ts).
 */
export interface N8nAuth {
  apiKey: string;
}

export function readN8nConfig(): N8nClientConfig | null {
  const rawBaseUrl = process.env.N8N_BASE_URL?.trim();
  const apiKey = process.env.N8N_API_KEY?.trim();
  if (!rawBaseUrl || !apiKey) return null;
  // Tolerate a scheme-less host (e.g. "n8n.notetrellis.com") — default https.
  const withScheme = /^https?:\/\//i.test(rawBaseUrl)
    ? rawBaseUrl
    : `https://${rawBaseUrl}`;
  return {
    baseUrl: withScheme.replace(/\/+$/, ""),
    apiKey,
    cfAccessClientId: process.env.CF_ACCESS_CLIENT_ID?.trim() || undefined,
    cfAccessClientSecret: process.env.CF_ACCESS_CLIENT_SECRET?.trim() || undefined,
  };
}

export function isN8nConfigured(): boolean {
  return readN8nConfig() !== null;
}

export class N8nRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string
  ) {
    super(message);
    this.name = "N8nRequestError";
  }
}

/**
 * The workflow server can't be reached: the home server is off or asleep, its
 * tunnel is down, or n8n isn't answering. Thrown INSTEAD of a generic error so
 * callers can tell the user to ask the admin to turn it on (owner, 2026-12-13:
 * the box is expected to be switched off at times). Also thrown by the
 * session calls in n8n-access/n8n-http.ts.
 */
export class N8nUnavailableError extends Error {
  constructor(
    message: string,
    readonly status: number | null
  ) {
    super(message);
    this.name = "N8nUnavailableError";
  }
}

/**
 * Gateway answers that mean "nothing behind the hostname": 502/503/504 from
 * the gate Worker or n8n's proxy, and Cloudflare's 520–530 (530 = tunnel down,
 * 521/522/523 = origin unreachable, 524 = timed out). An n8n 4xx is n8n
 * answering, so it isn't one of these.
 */
export function isN8nOfflineStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 530);
}

/** True for any error that means the workflow server is offline (pure: no I/O). */
export function isN8nOffline(error: unknown): boolean {
  return error instanceof N8nUnavailableError;
}

function authHeaders(config: N8nClientConfig, auth?: N8nAuth): Record<string, string> {
  const headers: Record<string, string> = {
    "X-N8N-API-KEY": auth?.apiKey || config.apiKey,
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (config.cfAccessClientId && config.cfAccessClientSecret) {
    headers["CF-Access-Client-Id"] = config.cfAccessClientId;
    headers["CF-Access-Client-Secret"] = config.cfAccessClientSecret;
  }
  // The gate Worker lets /api/v1 through only with the garden's header.
  const gate = process.env.N8N_GARDEN_GATE_SECRET?.trim();
  if (gate) headers["X-DG-Gate"] = gate;
  return headers;
}

async function n8nFetch<T>(
  path: string,
  init: { method: string; body?: unknown },
  auth?: N8nAuth
): Promise<T> {
  const config = readN8nConfig();
  if (!config) {
    throw new Error(
      "n8n is not configured (set N8N_BASE_URL and N8N_API_KEY). See docs/notes-feature/infrastructure/HOME-SERVER.md."
    );
  }

  const url = `${config.baseUrl}/api/v1${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method,
      headers: authHeaders(config, auth),
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    logger.error({
      layer: "route",
      event: "n8n_client:network_error",
      summary: error instanceof Error ? error.message : String(error),
      attrs: { path, method: init.method },
    });
    throw new N8nUnavailableError(`n8n request failed (network): ${init.method} ${path}`, null);
  }

  const text = await response.text();
  if (isN8nOfflineStatus(response.status)) {
    logger.warn({
      layer: "route",
      event: "n8n_client:offline",
      summary: `${response.status} on ${init.method} ${path}`,
      attrs: { status: response.status },
    });
    throw new N8nUnavailableError(`n8n unreachable (${response.status}) on ${init.method} ${path}`, response.status);
  }
  if (!response.ok) {
    logger.warn({
      layer: "route",
      event: "n8n_client:http_error",
      summary: `${response.status} on ${init.method} ${path}`,
      attrs: { status: response.status },
    });
    throw new N8nRequestError(
      `n8n API ${response.status} on ${init.method} ${path}`,
      response.status,
      text.slice(0, 500)
    );
  }

  return (text ? JSON.parse(text) : {}) as T;
}

/** n8n wraps single-resource responses as `{ data: ... }` on some endpoints. */
function unwrap<T>(payload: T | { data: T }): T {
  return payload && typeof payload === "object" && "data" in payload
    ? (payload as { data: T }).data
    : (payload as T);
}

export async function createN8nWorkflow(
  workflow: N8nWorkflow,
  auth?: N8nAuth
): Promise<N8nWorkflowSummary> {
  const result = await n8nFetch<N8nWorkflowSummary | { data: N8nWorkflowSummary }>(
    "/workflows",
    { method: "POST", body: workflow },
    auth
  );
  return unwrap(result);
}

export async function updateN8nWorkflow(
  workflowId: string,
  workflow: N8nWorkflow,
  auth?: N8nAuth
): Promise<N8nWorkflowSummary> {
  const result = await n8nFetch<N8nWorkflowSummary | { data: N8nWorkflowSummary }>(
    `/workflows/${encodeURIComponent(workflowId)}`,
    { method: "PUT", body: workflow },
    auth
  );
  return unwrap(result);
}

export async function getN8nWorkflow(
  workflowId: string,
  auth?: N8nAuth
): Promise<N8nWorkflowSummary | null> {
  try {
    const result = await n8nFetch<N8nWorkflowSummary | { data: N8nWorkflowSummary }>(
      `/workflows/${encodeURIComponent(workflowId)}`,
      { method: "GET" },
      auth
    );
    return unwrap(result);
  } catch (error) {
    if (error instanceof N8nRequestError && error.status === 404) return null;
    throw error;
  }
}

/**
 * The whole workflow object as n8n returns it (nodes, connections, settings,
 * active, updatedAt, …), for editing. null when n8n says 404.
 */
export async function getN8nWorkflowRaw(
  workflowId: string,
  auth?: N8nAuth
): Promise<Record<string, unknown> | null> {
  try {
    const result = await n8nFetch<Record<string, unknown> | { data: Record<string, unknown> }>(
      `/workflows/${encodeURIComponent(workflowId)}`,
      { method: "GET" },
      auth
    );
    return unwrap(result);
  } catch (error) {
    if (error instanceof N8nRequestError && error.status === 404) return null;
    throw error;
  }
}

/** PUT a full workflow body and return n8n's saved copy. n8n 2.x publishes at once if the flow is active. */
export async function putN8nWorkflowRaw(
  workflowId: string,
  body: unknown,
  auth?: N8nAuth
): Promise<Record<string, unknown>> {
  const result = await n8nFetch<Record<string, unknown> | { data: Record<string, unknown> }>(
    `/workflows/${encodeURIComponent(workflowId)}`,
    { method: "PUT", body },
    auth
  );
  return unwrap(result);
}

/** Recent executions of one workflow, newest first, with their run data (for error summaries). */
export async function listN8nExecutionsRaw(
  workflowId: string,
  limit: number,
  auth?: N8nAuth
): Promise<Array<Record<string, unknown>>> {
  const qs = new URLSearchParams({ workflowId, limit: String(limit), includeData: "true" });
  const result = await n8nFetch<{ data?: Array<Record<string, unknown>> }>(
    `/executions?${qs.toString()}`,
    { method: "GET" },
    auth
  );
  return Array.isArray(result?.data) ? result.data : [];
}

/**
 * Is the workflow server answering? A cheap authenticated list call (the
 * gate Worker only lets the garden's own /api/v1 calls through). Throws
 * N8nUnavailableError when it isn't — call it before side effects that would
 * otherwise be left half-done (a minted callback token with no n8n flow).
 */
export async function pingN8n(auth?: N8nAuth): Promise<void> {
  await n8nFetch("/workflows?limit=1", { method: "GET" }, auth);
}

export async function setN8nWorkflowActive(
  workflowId: string,
  active: boolean,
  auth?: N8nAuth
): Promise<void> {
  await n8nFetch(
    `/workflows/${encodeURIComponent(workflowId)}/${active ? "activate" : "deactivate"}`,
    { method: "POST" },
    auth
  );
}

export async function deleteN8nWorkflow(workflowId: string, auth?: N8nAuth): Promise<void> {
  try {
    await n8nFetch(`/workflows/${encodeURIComponent(workflowId)}`, {
      method: "DELETE",
    }, auth);
  } catch (error) {
    if (error instanceof N8nRequestError && error.status === 404) return;
    throw error;
  }
}

export async function getN8nExecution(
  executionId: string,
  auth?: N8nAuth
): Promise<N8nExecutionSummary | null> {
  try {
    const result = await n8nFetch<
      N8nExecutionSummary | { data: N8nExecutionSummary }
    >(`/executions/${encodeURIComponent(executionId)}`, { method: "GET" }, auth);
    return unwrap(result);
  } catch (error) {
    if (error instanceof N8nRequestError && error.status === 404) return null;
    throw error;
  }
}

export interface N8nCredentialSummary {
  id: string;
  name: string;
}

/**
 * Create an httpHeaderAuth credential holding the DG callback bearer token.
 * n8n stores credential `data` encrypted; the compiled HTTP Request nodes
 * reference this credential by id so the token never sits in plain workflow
 * parameters.
 */
export async function createN8nHeaderAuthCredential(
  name: string,
  bearerToken: string,
  auth?: N8nAuth
): Promise<N8nCredentialSummary> {
  const result = await n8nFetch<
    N8nCredentialSummary | { data: N8nCredentialSummary }
  >("/credentials", {
    method: "POST",
    body: {
      name,
      type: "httpHeaderAuth",
      data: { name: "Authorization", value: `Bearer ${bearerToken}` },
    },
  }, auth);
  return unwrap(result);
}

export async function deleteN8nCredential(credentialId: string, auth?: N8nAuth): Promise<void> {
  try {
    await n8nFetch(`/credentials/${encodeURIComponent(credentialId)}`, {
      method: "DELETE",
    }, auth);
  } catch (error) {
    if (error instanceof N8nRequestError && error.status === 404) return;
    throw error;
  }
}

/** The n8n instance origin (for building webhook URLs), or null if unconfigured. */
export function n8nBaseUrl(): string | null {
  return readN8nConfig()?.baseUrl ?? null;
}

/**
 * POST to an arbitrary n8n URL (a webhook trigger or a Wait-node resume URL,
 * not an /api/v1 path). These sit behind Cloudflare Access, so they carry the
 * CF service-token headers — but NOT the n8n API key (webhooks don't use it).
 */
export async function postToN8nUrl(
  url: string,
  body: unknown
): Promise<{ status: number; text: string }> {
  const config = readN8nConfig();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (config?.cfAccessClientId && config?.cfAccessClientSecret) {
    headers["CF-Access-Client-Id"] = config.cfAccessClientId;
    headers["CF-Access-Client-Secret"] = config.cfAccessClientSecret;
  }
  const response = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  return { status: response.status, text: await response.text() };
}
