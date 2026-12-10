import "server-only";

/**
 * A small client for the Vercel Sandbox REST API (https://vercel.com/docs/rest-api/sandboxes),
 * covering the seven calls the render backend makes.
 *
 * Why not `@vercel/sandbox` (the reputable SDK we first used): its methods are
 * Workflow SDK steps (`"use step"` inside the SDK's own files, and
 * `@workflow/serde` classes). DG builds with `withWorkflow`, whose builder
 * walks every Next entry and registers every step and serde file it reaches
 * into the generated `/.well-known/workflow/v1/step` route. Importing the SDK
 * anywhere put `@vercel/sandbox` and `@vercel/drives` into that route: the
 * Vercel builder ran out of memory on every preview of PR #343. Without the
 * SDK's code the build compiled in 114 s, but `@vercel/drives` crashed page-data
 * collection ("dynamic usage of require"). `withWorkflow` also strips any such
 * package from `serverExternalPackages`, so it can't be externalized. Hence
 * plain fetch: no dependency, nothing for the Workflow builder to find.
 *
 * The request shapes mirror the SDK's own API client (v5.2.0):
 * `/v3/sandboxes`, `/v2/sandboxes/{name}`, `/fork`, `/sessions/{id}/cmd`
 * (an NDJSON stream when `wait: true`; output only with `logs: true`),
 * `/sessions/{id}/stop`.
 */

import { getVercelOidcToken } from "@vercel/functions/oidc";

const API_BASE = "https://api.vercel.com";

export interface SandboxAuth {
  token: string;
  teamId: string;
  projectId: string;
}

export class SandboxApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface SandboxSession {
  id: string;
  memory: number;
  vcpus: number;
  status: string;
  /** Wall-clock ms, once the session has stopped. */
  duration?: number;
  activeCpuDurationMs?: number;
}

export interface SandboxInfo {
  name: string;
  status?: string;
  tags?: Record<string, string>;
  currentSnapshotId?: string;
}

export interface SandboxAndSession {
  sandbox: SandboxInfo;
  session: SandboxSession;
}

export interface SandboxCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** The OIDC token's own claims carry the team and project (the SDK reads them the same way). */
function claimsOf(token: string): { teamId?: string; projectId?: string } {
  const part = token.split(".")[1];
  if (!part) return {};
  try {
    const payload = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { owner_id?: string; project_id?: string };
    return { teamId: payload.owner_id, projectId: payload.project_id };
  } catch {
    return {};
  }
}

/**
 * Explicit credentials (DEMO_SANDBOX_TOKEN / _TEAM_ID / _PROJECT_ID, a
 * dedicated project — D16), else the deployment's own OIDC token.
 */
export async function resolveSandboxAuth(): Promise<SandboxAuth | null> {
  const token = process.env.DEMO_SANDBOX_TOKEN;
  const teamId = process.env.DEMO_SANDBOX_TEAM_ID;
  const projectId = process.env.DEMO_SANDBOX_PROJECT_ID;
  if (token && teamId && projectId) return { token, teamId, projectId };
  let oidc: string | undefined;
  try {
    oidc = await getVercelOidcToken();
  } catch {
    oidc = process.env.VERCEL_OIDC_TOKEN;
  }
  if (!oidc) return null;
  const claims = claimsOf(oidc);
  return claims.teamId && claims.projectId ? { token: oidc, teamId: claims.teamId, projectId: claims.projectId } : null;
}

async function call(
  auth: SandboxAuth,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  options: { query?: Record<string, string | undefined>; body?: unknown; timeoutMs?: number } = {},
): Promise<Response> {
  const url = new URL(API_BASE + path);
  url.searchParams.set("teamId", auth.teamId);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  const response = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${auth.token}`, "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
    cache: "no-store",
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new SandboxApiError(
      response.status,
      `Vercel Sandbox ${method} ${path.replace(/sessions\/[^/]+/, "sessions/…")} → ${response.status}${detail?.error?.message ? `: ${detail.error.message}` : ""}`,
      detail?.error?.code,
    );
  }
  return response;
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/** Read without resuming (no session starts, nothing is billed). */
export async function getSandbox(auth: SandboxAuth, name: string): Promise<SandboxAndSession> {
  return json(await call(auth, "GET", `/v2/sandboxes/${encodeURIComponent(name)}`, { query: { projectId: auth.projectId, resume: "false" } }));
}

export async function createSandbox(
  auth: SandboxAuth,
  params: {
    name: string;
    region: string;
    vcpus: number;
    timeoutMs: number;
    persistent: boolean;
    snapshotExpiration?: number;
    keepLastSnapshots?: { count: number; expiration?: number };
    tags?: Record<string, string>;
  },
): Promise<SandboxAndSession> {
  return json(
    await call(auth, "POST", "/v3/sandboxes", {
      body: {
        projectId: auth.projectId,
        name: params.name,
        region: params.region,
        resources: { vcpus: params.vcpus },
        timeout: params.timeoutMs,
        persistent: params.persistent,
        snapshotExpiration: params.snapshotExpiration,
        keepLastSnapshots: params.keepLastSnapshots,
        tags: params.tags,
      },
    }),
  );
}

export async function forkSandbox(
  auth: SandboxAuth,
  sourceSandbox: string,
  params: { persistent: boolean; timeoutMs: number; tags?: Record<string, string> },
): Promise<SandboxAndSession> {
  return json(
    await call(auth, "POST", `/v2/sandboxes/${encodeURIComponent(sourceSandbox)}/fork`, {
      query: { projectId: auth.projectId },
      body: { persistent: params.persistent, timeout: params.timeoutMs, tags: params.tags },
    }),
  );
}

export async function updateSandboxTags(auth: SandboxAuth, name: string, tags: Record<string, string>): Promise<void> {
  await call(auth, "PATCH", `/v2/sandboxes/${encodeURIComponent(name)}`, { query: { projectId: auth.projectId }, body: { tags } });
}

export async function deleteSandbox(auth: SandboxAuth, name: string): Promise<void> {
  await call(auth, "DELETE", `/v2/sandboxes/${encodeURIComponent(name)}`, {
    query: { projectId: auth.projectId, deleteOrphanSnapshots: "true" },
  });
}

/** Stop a session. A persistent sandbox snapshots on stop; the response carries the session's usage. */
export async function stopSession(auth: SandboxAuth, sessionId: string): Promise<SandboxSession> {
  const body = await json<{ session: SandboxSession }>(
    await call(auth, "POST", `/v2/sandboxes/sessions/${sessionId}/stop`, { timeoutMs: 120_000 }),
  );
  return body.session;
}

/** Split an NDJSON body into parsed records (a trailing partial line is ignored). */
async function* ndjson(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      let newline = buffered.indexOf("\n");
      while (newline >= 0) {
        const line = buffered.slice(0, newline).trim();
        buffered = buffered.slice(newline + 1);
        if (line) yield JSON.parse(line) as Record<string, unknown>;
        newline = buffered.indexOf("\n");
      }
    }
    const last = (buffered + decoder.decode()).trim();
    if (last) yield JSON.parse(last) as Record<string, unknown>;
  } finally {
    reader.releaseLock();
  }
}

/**
 * Run one command and wait for it. With `wait: true` the API streams NDJSON:
 * the command record, then `{stream, data}` log lines, then the finished
 * command with its exit code. If the stream ends early, fall back to asking
 * for the command's result (the SDK does the same).
 */
export async function runSandboxCommand(
  auth: SandboxAuth,
  sessionId: string,
  params: { command: string; args: string[]; cwd?: string; env?: Record<string, string>; sudo?: boolean; timeoutMs: number },
): Promise<SandboxCommandResult> {
  const response = await call(auth, "POST", `/v2/sandboxes/sessions/${sessionId}/cmd`, {
    // `logs: true` streams stdout/stderr with the command; without it only the exit code comes back.
    body: { command: params.command, args: params.args, cwd: params.cwd, env: params.env, sudo: params.sudo, wait: true, logs: true },
    timeoutMs: params.timeoutMs,
  });
  if (!response.body) throw new SandboxApiError(response.status, "Vercel Sandbox sent no command stream");
  let commandId: string | undefined;
  let stdout = "";
  let stderr = "";
  for await (const record of ndjson(response.body)) {
    const command = record.command as { id?: string; exitCode?: number | null } | undefined;
    if (command) {
      commandId = command.id ?? commandId;
      if (typeof command.exitCode === "number") return { exitCode: command.exitCode, stdout, stderr };
      continue;
    }
    if (record.stream === "stdout") stdout += String(record.data ?? "");
    else if (record.stream === "stderr") stderr += String(record.data ?? "");
    else if (record.stream === "error") {
      const data = record.data as { code?: string; message?: string } | undefined;
      throw new SandboxApiError(500, `Vercel Sandbox command stream failed: ${data?.message ?? "unknown error"}`, data?.code);
    }
  }
  if (!commandId) throw new SandboxApiError(502, "Vercel Sandbox ended the command stream before it started");
  const finished = await json<{ command: { exitCode: number } }>(
    await call(auth, "GET", `/v2/sandboxes/sessions/${sessionId}/cmd/${commandId}`, { query: { wait: "true" }, timeoutMs: params.timeoutMs }),
  );
  // The output so far may be partial: read the whole log again.
  const logs = await call(auth, "GET", `/v2/sandboxes/sessions/${sessionId}/cmd/${commandId}/logs`, { timeoutMs: 60_000 });
  stdout = "";
  stderr = "";
  if (logs.body) {
    for await (const record of ndjson(logs.body)) {
      if (record.stream === "stdout") stdout += String(record.data ?? "");
      else if (record.stream === "stderr") stderr += String(record.data ?? "");
    }
  }
  return { exitCode: finished.command.exitCode, stdout, stderr };
}
