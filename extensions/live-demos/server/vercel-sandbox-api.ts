import "server-only";

/**
 * A small client for the Vercel Sandbox REST API (https://vercel.com/docs/rest-api/sandboxes),
 * covering the calls the render backend and the cloud workspace (L2d) make.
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
 * `/v3/sandboxes`, `/v2/sandboxes/{name}` (`resume=true` starts a session),
 * `/fork`, `/sessions/{id}/cmd` (an NDJSON stream when `wait: true`; output
 * only with `logs: true`; without `wait` it answers the started command),
 * `/sessions/{id}/fs/write` (a gzipped tar, `x-cwd` = where to extract),
 * `/sessions/{id}/fs/read`, `/sessions/{id}/extend-timeout`,
 * `/sessions/{id}/stop`, and `GET /v2/sandboxes` (list).
 */

import { gzipSync } from "node:zlib";
import { tarFiles, type TarFile } from "../lib/tar";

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
  currentSessionId?: string;
}

/** A public route to a port the sandbox exposes. */
export interface SandboxRoute {
  url: string;
  subdomain: string;
  port: number;
}

export interface SandboxAndSession {
  sandbox: SandboxInfo;
  session: SandboxSession;
  routes?: SandboxRoute[];
  /** Set when this request started a new session from the snapshot. */
  resumed?: boolean;
}

/**
 * Egress for a sandbox (REST shape: `{ mode: "custom", allowedDomains }`).
 * Cloud workspaces start deny-by-default with only the npm registry allowed
 * (LIVE-DEMOS-PLAN §16.1, D40): a demo package that phones home gets no route.
 */
export interface SandboxNetworkPolicy {
  mode: "allow-all" | "deny-all" | "custom";
  allowedDomains?: string[];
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
    ports?: number[];
    networkPolicy?: SandboxNetworkPolicy;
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
        ports: params.ports,
        networkPolicy: params.networkPolicy,
      },
    }),
  );
}

/** Resume a stopped (persistent) sandbox: starts a session from its snapshot, or returns the running one. */
export async function resumeSandbox(auth: SandboxAuth, name: string): Promise<SandboxAndSession> {
  return json(await call(auth, "GET", `/v2/sandboxes/${encodeURIComponent(name)}`, { query: { projectId: auth.projectId, resume: "true" }, timeoutMs: 120_000 }));
}

/** Sandboxes in the project whose names start with `namePrefix` (one page; DG keeps few). */
export async function listSandboxes(auth: SandboxAuth, namePrefix: string, limit = 100): Promise<SandboxInfo[]> {
  const body = await json<{ sandboxes?: SandboxInfo[] }>(
    await call(auth, "GET", "/v2/sandboxes", { query: { project: auth.projectId, namePrefix, limit: String(limit) } }),
  );
  return body.sandboxes ?? [];
}

export async function forkSandbox(
  auth: SandboxAuth,
  sourceSandbox: string,
  params: {
    persistent: boolean;
    timeoutMs: number;
    tags?: Record<string, string>;
    name?: string;
    ports?: number[];
    snapshotExpiration?: number;
    keepLastSnapshots?: { count: number; expiration?: number };
    networkPolicy?: SandboxNetworkPolicy;
  },
): Promise<SandboxAndSession> {
  return json(
    await call(auth, "POST", `/v2/sandboxes/${encodeURIComponent(sourceSandbox)}/fork`, {
      query: { projectId: auth.projectId },
      body: {
        name: params.name,
        persistent: params.persistent,
        timeout: params.timeoutMs,
        tags: params.tags,
        ports: params.ports,
        snapshotExpiration: params.snapshotExpiration,
        keepLastSnapshots: params.keepLastSnapshots,
        networkPolicy: params.networkPolicy,
      },
    }),
  );
}

/**
 * Replace the sandbox's egress policy. Applies to the attached session at once
 * and is saved for future sessions; never resumes a stopped sandbox.
 */
export async function updateSandboxNetworkPolicy(auth: SandboxAuth, name: string, networkPolicy: SandboxNetworkPolicy): Promise<void> {
  await call(auth, "PATCH", `/v2/sandboxes/${encodeURIComponent(name)}`, { query: { projectId: auth.projectId }, body: { networkPolicy } });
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

/** Keep a session alive `durationMs` longer (Vercel stops it at its timeout otherwise). */
export async function extendSessionTimeout(auth: SandboxAuth, sessionId: string, durationMs: number): Promise<void> {
  await call(auth, "POST", `/v2/sandboxes/sessions/${sessionId}/extend-timeout`, { body: { duration: durationMs } });
}

/**
 * Write files into a running session: one gzipped tar, extracted under
 * `extractDir` (file paths are relative to it). The SDK's writeFiles does
 * exactly this with tar-stream; ../lib/tar.ts is the dependency-free version.
 */
export async function writeSandboxFiles(auth: SandboxAuth, sessionId: string, extractDir: string, files: TarFile[]): Promise<void> {
  if (files.length === 0) return;
  const url = new URL(`${API_BASE}/v2/sandboxes/sessions/${sessionId}/fs/write`);
  url.searchParams.set("teamId", auth.teamId);
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${auth.token}`, "content-type": "application/gzip", "x-cwd": extractDir },
    body: new Uint8Array(gzipSync(tarFiles(files))),
    signal: AbortSignal.timeout(120_000),
    cache: "no-store",
  });
  if (!response.ok) {
    const detail = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new SandboxApiError(response.status, `Vercel Sandbox fs/write → ${response.status}${detail?.error?.message ? `: ${detail.error.message}` : ""}`, detail?.error?.code);
  }
}

/** Read one file from a running session; null when it doesn't exist. */
export async function readSandboxFile(auth: SandboxAuth, sessionId: string, path: string, cwd?: string): Promise<Buffer | null> {
  const url = new URL(`${API_BASE}/v2/sandboxes/sessions/${sessionId}/fs/read`);
  url.searchParams.set("teamId", auth.teamId);
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${auth.token}`, "content-type": "application/json" },
    body: JSON.stringify({ path, cwd }),
    signal: AbortSignal.timeout(60_000),
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!response.ok || !(response.headers.get("content-type") ?? "").includes("application/octet-stream")) {
    throw new SandboxApiError(response.status, `Vercel Sandbox fs/read → ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

/** Start a command and return at once (a server that keeps running: the dev server, the gate). */
export async function startSandboxCommand(
  auth: SandboxAuth,
  sessionId: string,
  params: { command: string; args: string[]; cwd?: string; env?: Record<string, string> },
): Promise<string | undefined> {
  const body = await json<{ command?: { id?: string } }>(
    await call(auth, "POST", `/v2/sandboxes/sessions/${sessionId}/cmd`, {
      body: { command: params.command, args: params.args, cwd: params.cwd, env: params.env },
    }),
  );
  return body.command?.id;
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
