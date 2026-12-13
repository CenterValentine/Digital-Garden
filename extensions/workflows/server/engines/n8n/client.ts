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
    throw new Error(`n8n request failed (network): ${init.method} ${path}`);
  }

  const text = await response.text();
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
