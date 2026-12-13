import "server-only";

/**
 * Cloud workspaces for phone sessions (LIVE-DEMOS-PLAN §14.5–14.8, L2d): a
 * per-demo Vercel Sandbox where `garden_demo_run` runs a toolchain demo's
 * commands when the AI has no desktop to run them on.
 *
 *  - DG drives the VM from outside, over REST (./vercel-sandbox-api.ts — never
 *    the SDK, D29). The VM holds no DG credential.
 *  - Before each command DG pushes the garden files that changed since the last
 *    push; after it, DG pulls changed text files back through Finder's own
 *    rules (floor, toolchain ignores, .dgignore, limits, D17 text items).
 *    `node_modules` lives only in the sandbox's snapshot.
 *  - One persistent sandbox per demo (`demo-<id>`): stopping it snapshots it
 *    (one snapshot kept, 3-day expiry), so resuming takes seconds. New ones
 *    fork `dg-toolchain-base` (npm cache warmed with Vite/React/Tailwind) when
 *    it is ready, else start from the plain image.
 *  - Cost layers (§14.6): Vercel stops the VM 10 min after DG last extended it;
 *    one running session per user; the cleanup cron (../server/workspace-sweep)
 *    pauses idle sessions after 5 min and any session after 2 h; the monthly
 *    wall counts running sessions too; the spend webhook switches it all off.
 *  - The dev server (serve) sits behind a tiny gate on the exposed port that
 *    answers only requests carrying this session's secret; the draft host adds
 *    it server-side (./host.ts).
 *
 * Session bookkeeping lives in DemoPayload.settings.workspace (no migration).
 */

import crypto from "node:crypto";
import { after } from "next/server";
import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { consumeRateLimit } from "@/lib/infrastructure/rate-limiting/service";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import {
  SandboxApiError,
  createSandbox,
  deleteSandbox,
  extendSessionTimeout,
  forkSandbox,
  getSandbox,
  readSandboxFile,
  resolveSandboxAuth,
  resumeSandbox,
  runSandboxCommand,
  startSandboxCommand,
  stopSession,
  updateSandboxNetworkPolicy,
  updateSandboxTags,
  writeSandboxFiles,
  type SandboxAndSession,
  type SandboxAuth,
} from "./vercel-sandbox-api";
import { sandboxCredentialsAvailable } from "./sandbox-render";
import { checkSandboxWall, recordSandboxUsage } from "./sandbox-ledger";
import { planDemoSite, commitBuildRelease, releaseFileKey, resolveDemoSiteRoot, type BuildFile, type DemoRecord, type PublishOutcome } from "./service";
import { writeDemoFiles } from "./ai-files";
import { commandDependencyRefusal, managedPnpmWorkspace } from "./deps";
import { PNPM_WORKSPACE_FILE } from "../lib/deps";
import { demoIgnoreRules, demoSyncDecision, type DemoSyncContext } from "./sync-gate";
import { noteDemoChange } from "./change-log";
import { readDemoSettings, type DemoWorkspaceState } from "../lib/demo-settings";
import { DGIGNORE_NAME, MAX_DEMO_TEXT_ITEM_BYTES, demoTextItemFor, isSyncFloorName } from "../lib/sync-rules";
import { MAX_DEMO_FILE_BYTES } from "../lib/preflight";
import { parseDemoPath } from "../lib/site-files";
import {
  WORKSPACE_COMMAND_MAX_MS,
  WORKSPACE_DEV_PORT,
  WORKSPACE_DIR,
  WORKSPACE_GATE_PORT,
  WORKSPACE_MAX_SESSION_MS,
  WORKSPACE_MEMORY_MB,
  WORKSPACE_NETWORK_POLICY,
  WORKSPACE_OUTPUT_TAIL,
  WORKSPACE_SNAPSHOT_EXPIRATION_MS,
  WORKSPACE_VCPUS,
  WORKSPACE_VM_TIMEOUT_MS,
  looksLikeDevServer,
  workspaceSandboxName,
  type WorkspacePhase,
} from "../lib/workspace-policy";

export const WORKSPACE_BASE_NAME = "dg-toolchain-base";
/** Bump to rebuild the base. */
export const WORKSPACE_BASE_RECIPE = "node-vite-react-tailwind.r2-registry-only";
const REGION = "sfo1";
const MARKER = "/tmp/.dg-run-marker";
const GATE_PATH = "/vercel/dg-gate.mjs";
const MAX_PULL_FILES = 200;
const BASE_BUILD_TIMEOUT_MS = 10 * 60_000;

/**
 * The gate in front of the dev server: only requests carrying this session's
 * secret reach it (the draft host adds the header server-side). Everything
 * else — anyone who finds the sandbox's public route — gets a 403.
 */
export const WORKSPACE_GATE_PROGRAM = `
import http from "node:http";
const secret = process.env.DG_GATE_SECRET || "";
const target = Number(process.env.DG_DEV_PORT || ${WORKSPACE_DEV_PORT});
http.createServer((req, res) => {
  if (!secret || req.headers["x-dg-gate"] !== secret) { res.writeHead(403, { "content-type": "text/plain" }); res.end("forbidden"); return; }
  const headers = { ...req.headers };
  delete headers["x-dg-gate"];
  headers.host = "localhost:" + target;
  const upstream = http.request({ host: "127.0.0.1", port: target, method: req.method, path: req.url, headers }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers);
    r.pipe(res);
  });
  upstream.on("error", () => { res.writeHead(502, { "content-type": "text/plain" }); res.end("The dev server isn't answering yet."); });
  req.pipe(upstream);
}).listen(Number(process.env.DG_GATE_PORT || ${WORKSPACE_GATE_PORT}), "0.0.0.0");
`;

// ── Availability ──────────────────────────────────────────────────────────

/** Flat on purpose (`strict: false`). */
export interface WorkspaceAvailability {
  ok: boolean;
  reason?: string;
}

export async function workspaceAvailability(): Promise<WorkspaceAvailability> {
  if (!(await getPlatformSetting("liveDemos.sandboxWorkspace"))) {
    return { ok: false, reason: "cloud workspaces are switched off in the admin panel (Admin → Live Demos)" };
  }
  if (!sandboxCredentialsAvailable()) return { ok: false, reason: "this server has no Vercel Sandbox credentials (DEMO_SANDBOX_TOKEN)" };
  const wall = await checkSandboxWall();
  if (!wall.allowed) return { ok: false, reason: `this month's sandbox budget ($${wall.capUsd}) is used up` };
  return { ok: true };
}

async function auth(): Promise<SandboxAuth> {
  const resolved = await resolveSandboxAuth();
  if (!resolved) throw new Error("no Vercel Sandbox credentials (DEMO_SANDBOX_TOKEN / _TEAM_ID / _PROJECT_ID)");
  return resolved;
}

// ── Bookkeeping in DemoPayload.settings.workspace ────────────────────────

export async function readWorkspaceState(demoId: string): Promise<DemoWorkspaceState> {
  const row = await prisma.demoPayload.findUnique({ where: { contentId: demoId }, select: { settings: true } });
  return readDemoSettings(row?.settings).workspace;
}

/** Read-modify-write the workspace block (other settings untouched). */
async function writeWorkspaceState(demoId: string, next: DemoWorkspaceState): Promise<void> {
  const row = await prisma.demoPayload.findUnique({ where: { contentId: demoId }, select: { settings: true } });
  const stored = row?.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? (row.settings as Record<string, unknown>) : {};
  await prisma.demoPayload.update({
    where: { contentId: demoId },
    data: { settings: { ...stored, workspace: next } as unknown as Prisma.InputJsonValue },
  });
}

/** What's left once a session is gone: the sandbox exists, what was pushed is in its snapshot. */
function pausedState(state: DemoWorkspaceState): DemoWorkspaceState {
  return { created: state.created, pushed: state.pushed };
}

// ── Stopping (and the ledger) ─────────────────────────────────────────────

/**
 * Stop a demo's running session (a persistent sandbox snapshots itself on
 * stop) and write it to the ledger. Idempotent; never throws.
 */
export async function stopWorkspace(demoId: string, reason: string): Promise<boolean> {
  const state = await readWorkspaceState(demoId).catch(() => ({}) as DemoWorkspaceState);
  if (!state.sessionId) return false;
  const startedAt = state.startedAt ? Date.parse(state.startedAt) : Date.now();
  let report: { durationMs: number; memoryMb: number; vcpus: number; activeCpuMs?: number; estimated: boolean };
  try {
    const stopped = await stopSession(await auth(), state.sessionId);
    report = {
      durationMs: stopped.duration ?? Date.now() - startedAt,
      memoryMb: stopped.memory ?? WORKSPACE_MEMORY_MB,
      vcpus: stopped.vcpus ?? WORKSPACE_VCPUS,
      activeCpuMs: stopped.activeCpuDurationMs,
      estimated: stopped.duration === undefined || stopped.activeCpuDurationMs === undefined,
    };
  } catch {
    // Already stopped by Vercel (its own timeout): charge up to where that timeout fell.
    const timeoutAt = state.lastActivityAt ? Date.parse(state.lastActivityAt) + WORKSPACE_VM_TIMEOUT_MS : startedAt + WORKSPACE_VM_TIMEOUT_MS;
    report = { durationMs: Math.max(0, Math.min(Date.now(), timeoutAt) - startedAt), memoryMb: WORKSPACE_MEMORY_MB, vcpus: WORKSPACE_VCPUS, estimated: true };
  }
  await writeWorkspaceState(demoId, pausedState(state)).catch(() => undefined);
  await recordSandboxUsage({ purpose: "demo-workspace", demoId, userId: state.userId, outcome: "ok", ...report });
  logger.info({ layer: "external", event: "demo_workspace:stopped", summary: `stopped a cloud workspace (${reason})`, attrs: { demo_id: demoId, reason } });
  return true;
}

// ── The base (warm npm cache) ─────────────────────────────────────────────

export async function workspaceBaseState(credentials: SandboxAuth): Promise<"ready" | "missing" | "stale"> {
  try {
    const { sandbox } = await getSandbox(credentials, WORKSPACE_BASE_NAME);
    return sandbox.tags?.recipe === WORKSPACE_BASE_RECIPE && sandbox.currentSnapshotId ? "ready" : "stale";
  } catch (error) {
    if (error instanceof SandboxApiError && error.status === 404) return "missing";
    throw error;
  }
}

async function sh(credentials: SandboxAuth, sessionId: string, script: string, timeoutMs = BASE_BUILD_TIMEOUT_MS, sudo = false) {
  return runSandboxCommand(credentials, sessionId, { command: "bash", args: ["-lc", script], sudo, timeoutMs });
}

/** Warm the npm cache with a Vite + React + Tailwind template so a demo's first install is quick. ~1 min. */
export async function buildWorkspaceBase(): Promise<void> {
  const credentials = await auth();
  const state = await workspaceBaseState(credentials);
  if (state === "ready") return;
  if (state === "stale") await deleteSandbox(credentials, WORKSPACE_BASE_NAME);
  const startedAt = Date.now();
  const { session } = await createSandbox(credentials, {
    name: WORKSPACE_BASE_NAME,
    region: REGION,
    vcpus: WORKSPACE_VCPUS,
    timeoutMs: BASE_BUILD_TIMEOUT_MS,
    persistent: true,
    snapshotExpiration: 0,
    keepLastSnapshots: { count: 1, expiration: 0 },
    tags: { purpose: "workspace-base", recipe: "building" },
    networkPolicy: WORKSPACE_NETWORK_POLICY,
  });
  let outcome: "ok" | "failed" = "failed";
  try {
    const result = await sh(
      credentials,
      session.id,
      "set -euo pipefail; mkdir -p /tmp/warm && cd /tmp/warm && npm init -y >/dev/null && " +
        "npm install --no-audit --no-fund vite @vitejs/plugin-react react react-dom tailwindcss @tailwindcss/vite typescript >/dev/null && " +
        `mkdir -p ${WORKSPACE_DIR} && rm -rf /tmp/warm`,
    );
    if (result.exitCode !== 0) throw new Error(`base build exited ${result.exitCode}: ${result.stderr.trim().slice(-300)}`);
    await updateSandboxTags(credentials, WORKSPACE_BASE_NAME, { purpose: "workspace-base", recipe: WORKSPACE_BASE_RECIPE });
    outcome = "ok";
  } finally {
    let report = { durationMs: Date.now() - startedAt, memoryMb: WORKSPACE_MEMORY_MB, vcpus: WORKSPACE_VCPUS, activeCpuMs: undefined as number | undefined, estimated: true };
    try {
      const stopped = await stopSession(credentials, session.id);
      report = {
        durationMs: stopped.duration ?? report.durationMs,
        memoryMb: stopped.memory ?? report.memoryMb,
        vcpus: stopped.vcpus ?? report.vcpus,
        activeCpuMs: stopped.activeCpuDurationMs,
        estimated: stopped.duration === undefined,
      };
    } catch {
      // its own timeout stops it
    }
    await recordSandboxUsage({ purpose: "workspace-base", outcome, ...report });
  }
}

async function scheduleBaseBuild(): Promise<void> {
  const lease = await consumeRateLimit({ key: "sandbox-workspace-base-build", limit: 1, windowSeconds: 600, quiet: true });
  if (!lease.ok) return;
  const build = async () => {
    try {
      await buildWorkspaceBase();
    } catch (error) {
      logger.error({ layer: "external", event: "demo_workspace:base_build_failed", summary: "couldn't build the workspace base", error });
    }
  };
  try {
    after(build);
  } catch {
    void build();
  }
}

// ── Starting / resuming ───────────────────────────────────────────────────

interface Session {
  credentials: SandboxAuth;
  sessionId: string;
  phase: WorkspacePhase;
  firstStart: boolean;
  rebuilt: boolean;
  pausedOther: string[];
  state: DemoWorkspaceState;
}

function gateRoute(started: SandboxAndSession): string | undefined {
  return started.routes?.find((route) => route.port === WORKSPACE_GATE_PORT)?.url;
}

/** One running session per user (§14.6 layer 2): pause the user's other demos' sessions. */
async function pauseOtherSessions(userId: string, keepDemoId: string): Promise<string[]> {
  const rows = await prisma.$queryRaw<Array<{ demoId: string; title: string }>>`
    SELECT d."contentId"::text AS "demoId", n.title
    FROM "DemoPayload" d JOIN "ContentNode" n ON n.id = d."contentId"
    WHERE d.settings->'workspace'->>'sessionId' IS NOT NULL
      AND d.settings->'workspace'->>'userId' = ${userId}
      AND d."contentId" <> ${keepDemoId}::uuid`;
  for (const row of rows) await stopWorkspace(row.demoId, "another demo's workspace started");
  return rows.map((row) => row.title);
}

async function ensureSession(demo: DemoRecord, userId: string): Promise<Session> {
  const credentials = await auth();
  const name = workspaceSandboxName(demo.contentId);
  let state = await readWorkspaceState(demo.contentId);

  if (state.sessionId) {
    try {
      const { sandbox } = await getSandbox(credentials, name);
      if (sandbox.status === "running" && sandbox.currentSessionId === state.sessionId) {
        return { credentials, sessionId: state.sessionId, phase: "running", firstStart: false, rebuilt: false, pausedOther: [], state };
      }
    } catch {
      // fall through: treat as stopped
    }
    // Vercel stopped it (its timeout): record what it cost, then resume.
    await stopWorkspace(demo.contentId, "found stopped");
    state = await readWorkspaceState(demo.contentId);
  }

  const pausedOther = await pauseOtherSessions(userId, demo.contentId);
  let started: SandboxAndSession;
  let phase: WorkspacePhase = "resumed";
  let rebuilt = false;
  const fresh = async (): Promise<SandboxAndSession> => {
    const common = {
      persistent: true,
      timeoutMs: WORKSPACE_VM_TIMEOUT_MS,
      ports: [WORKSPACE_GATE_PORT],
      snapshotExpiration: WORKSPACE_SNAPSHOT_EXPIRATION_MS,
      keepLastSnapshots: { count: 1, expiration: WORKSPACE_SNAPSHOT_EXPIRATION_MS },
      tags: { purpose: "demo-workspace", demo: demo.contentId },
      networkPolicy: WORKSPACE_NETWORK_POLICY,
    };
    if ((await workspaceBaseState(credentials).catch(() => "missing" as const)) === "ready") {
      return forkSandbox(credentials, WORKSPACE_BASE_NAME, { ...common, name });
    }
    await scheduleBaseBuild();
    return createSandbox(credentials, { ...common, name, region: REGION, vcpus: WORKSPACE_VCPUS });
  };
  try {
    started = await resumeSandbox(credentials, name);
    // A sandbox made before the egress rule (or edited by hand) gets it now,
    // before anything runs. If it can't be applied, nothing runs.
    await updateSandboxNetworkPolicy(credentials, name, WORKSPACE_NETWORK_POLICY);
  } catch (error) {
    if (error instanceof SandboxApiError && error.status === 404) {
      started = await fresh();
      phase = "started";
    } else if (error instanceof SandboxApiError && error.status === 410) {
      // The snapshot expired (3 days unused): start over; packages reinstall.
      await deleteSandbox(credentials, name).catch(() => undefined);
      started = await fresh();
      phase = "started";
      rebuilt = true;
    } else {
      throw error;
    }
  }
  const now = new Date().toISOString();
  const next: DemoWorkspaceState = {
    sessionId: started.session.id,
    userId,
    startedAt: now,
    lastActivityAt: now,
    routeUrl: gateRoute(started),
    gateSecret: crypto.randomBytes(24).toString("base64url"),
    serving: false,
    created: true,
    // A new sandbox holds nothing we pushed; a resumed one holds the snapshot.
    pushed: phase === "started" ? {} : state.pushed ?? {},
  };
  await writeWorkspaceState(demo.contentId, next);
  await sh(credentials, next.sessionId!, `mkdir -p ${WORKSPACE_DIR}`, 30_000);
  return { credentials, sessionId: next.sessionId!, phase, firstStart: !state.created, rebuilt, pausedOther, state: next };
}

// ── Push: garden → workspace ──────────────────────────────────────────────

async function readAll(stream: ReadableStream): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Write the garden files that changed since the last push; remove ones the garden deleted. */
async function pushChanges(demo: DemoRecord, session: Session): Promise<{ written: number; removed: number }> {
  const site = await planDemoSite(demo);
  const pushed = { ...(session.state.pushed ?? {}) };
  const next: Record<string, string> = {};
  const files: Array<{ path: string; content: Buffer }> = [];
  const storages = new Map<string, Awaited<ReturnType<typeof getUserStorageProvider>>>();
  for (const entry of site.plan.entries) {
    const text = site.texts.get(entry.nodeId);
    const file = site.files.get(entry.nodeId);
    const key = text !== undefined ? crypto.createHash("sha256").update(text).digest("hex") : file ? `file:${file.storageKey}:${file.size}` : null;
    if (!key) continue;
    next[entry.path] = key;
    if (pushed[entry.path] === key) continue;
    if (text !== undefined) {
      files.push({ path: entry.path, content: Buffer.from(text, "utf8") });
    } else if (file) {
      let storage = storages.get(file.storageProvider);
      if (!storage) {
        storage = await getUserStorageProvider(demo.ownerId, file.storageProvider as "r2" | "s3" | "vercel");
        storages.set(file.storageProvider, storage);
      }
      files.push({ path: entry.path, content: await readAll(await storage.getFileStream(file.storageKey)) });
    }
  }
  // Only files DG wrote are ever removed — never node_modules or the workspace's own output.
  const removed = Object.keys(pushed).filter((path) => !(path in next));
  await writeSandboxFiles(session.credentials, session.sessionId, WORKSPACE_DIR, files);
  if (removed.length) {
    await runSandboxCommand(session.credentials, session.sessionId, {
      command: "rm",
      args: ["-f", "--", ...removed],
      cwd: WORKSPACE_DIR,
      timeoutMs: 60_000,
    });
  }
  session.state.pushed = next;
  await writeWorkspaceState(demo.contentId, session.state);
  return { written: files.length, removed: removed.length };
}

// ── Pull: workspace → garden (Finder's rules) ─────────────────────────────

export interface PullReport {
  written: string[];
  refused: Array<{ path: string; reason: string }>;
  /** Changed in the workspace but kept there (binary, too large, ignored). */
  kept: Array<{ path: string; reason: string }>;
}

/** Is any segment Finder housekeeping or the floor (never garden content)? */
function keptByFloor(path: string): string | null {
  for (const segment of path.split("/")) {
    if (isSyncFloorName(segment)) return `${segment} never syncs`;
    if (segment.startsWith(".") && segment !== DGIGNORE_NAME) return "dotfiles stay in the workspace";
  }
  return null;
}

async function pullChanges(demo: DemoRecord, session: Session, outputDir: string): Promise<PullReport> {
  const report: PullReport = { written: [], refused: [], kept: [] };
  const listed = await runSandboxCommand(session.credentials, session.sessionId, {
    command: "bash",
    args: [
      "-lc",
      `cd ${WORKSPACE_DIR} && find . -type f -newer ${MARKER} -not -path './node_modules/*' -not -path '*/node_modules/*' -not -path './.git/*' -printf '%s\\t%P\\n' | head -n ${MAX_PULL_FILES * 4}`,
    ],
    timeoutMs: 60_000,
  });
  if (listed.exitCode !== 0) return report;
  const rows = listed.stdout
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((parts) => parts.length === 2 && parts[1])
    .map(([size, path]) => ({ size: Number(size), path }));
  if (rows.length === 0) return report;

  const site = await planDemoSite(demo);
  const rootId = resolveDemoSiteRoot(demo);
  const rules = await demoIgnoreRules(rootId, demo.settings.toolchain);
  const outPrefix = `${outputDir.replace(/\/+$/, "")}/`;
  const stampByPath = new Map(site.plan.entries.map((entry) => [entry.path, (site.stamps.get(entry.nodeId) ?? new Date(0)).toISOString()]));
  const textByPath = new Map(site.plan.entries.map((entry) => [entry.path, site.texts.get(entry.nodeId)]));

  for (const row of rows.slice(0, MAX_PULL_FILES)) {
    const parsed = parseDemoPath(row.path);
    if (parsed.error || !parsed.path || !parsed.segments) {
      report.kept.push({ path: row.path, reason: parsed.error ?? "not a site path" });
      continue;
    }
    const path = parsed.path;
    const floor = keptByFloor(path);
    if (floor) {
      report.kept.push({ path, reason: floor });
      continue;
    }
    if (path.startsWith(outPrefix) || rules.ignores(path, false)) {
      report.kept.push({ path, reason: "build output / .dgignore — stays in the workspace" });
      continue;
    }
    if (row.size > MAX_DEMO_TEXT_ITEM_BYTES) {
      report.kept.push({ path, reason: "larger than 1 MB" });
      continue;
    }
    const bytes = await readSandboxFile(session.credentials, session.sessionId, path, WORKSPACE_DIR);
    if (!bytes) continue;
    const name = parsed.segments[parsed.segments.length - 1];
    const text = demoTextItemFor(name, bytes);
    if (!text) {
      report.kept.push({ path, reason: "not a text file (binary files stay in the workspace)" });
      continue;
    }
    if (textByPath.get(path) === text.text) continue; // unchanged (e.g. touched by a formatter)
    const existing = stampByPath.get(path);
    if (!existing) {
      // A new file: Finder's limits apply (count, size, burst).
      const ctx: DemoSyncContext = {
        demoId: demo.contentId,
        demoTitle: demo.title,
        rootId,
        relativeDir: parsed.segments.slice(0, -1),
        toolchain: demo.settings.toolchain,
      };
      const decision = await demoSyncDecision(ctx, name, false, bytes);
      if (decision.excluded) {
        report.kept.push({ path, reason: decision.excluded });
        continue;
      }
    }
    const [result] = await writeDemoFiles(demo, [{ path, content: text.text, expectUpdatedAt: existing }]);
    if (result.action === "refused") {
      report.refused.push({ path, reason: result.reason ?? "refused" });
      continue;
    }
    report.written.push(path);
    session.state.pushed = { ...(session.state.pushed ?? {}), [path]: crypto.createHash("sha256").update(text.text).digest("hex") };
  }
  if (rows.length > MAX_PULL_FILES) report.kept.push({ path: `(${rows.length - MAX_PULL_FILES} more)`, reason: "more than 200 changed files in one step" });
  if (report.written.length) {
    await writeWorkspaceState(demo.contentId, session.state);
    noteDemoChange(demo.contentId, "workspace", report.written[report.written.length - 1]);
  }
  return report;
}

// ── Publish a build from the workspace ────────────────────────────────────

async function publishFromWorkspace(demo: DemoRecord, session: Session, outputDir: string): Promise<{ outcome?: PublishOutcome; error?: string }> {
  const listed = await runSandboxCommand(session.credentials, session.sessionId, {
    command: "bash",
    args: ["-lc", `cd ${WORKSPACE_DIR} && test -d '${outputDir}' && cd '${outputDir}' && find . -type f -printf '%s\\t%P\\n'`],
    timeoutMs: 60_000,
  });
  if (listed.exitCode !== 0) return { error: `There is no ${outputDir}/ folder in the workspace — run the build first.` };
  const rows = listed.stdout.split("\n").map((line) => line.split("\t")).filter((p) => p.length === 2 && p[1]);
  if (rows.length === 0) return { error: `${outputDir}/ is empty — run the build first.` };
  const releaseId = crypto.randomUUID();
  const storage = await getUserStorageProvider(demo.ownerId);
  const files: BuildFile[] = [];
  for (const [sizeText, relative] of rows) {
    const parsed = parseDemoPath(relative);
    if (parsed.error || !parsed.path) return { error: `${relative}: ${parsed.error}` };
    if (Number(sizeText) > MAX_DEMO_FILE_BYTES) return { error: `${parsed.path} is larger than 25 MB.` };
    const bytes = await readSandboxFile(session.credentials, session.sessionId, `${outputDir}/${relative}`, WORKSPACE_DIR);
    if (!bytes) return { error: `couldn't read ${parsed.path} from the workspace` };
    await storage.uploadFile(releaseFileKey(demo.contentId, releaseId, parsed.path), bytes, "application/octet-stream");
    const text = bytes.length <= MAX_DEMO_TEXT_ITEM_BYTES && /\.(?:html?|css|m?js|cjs|json|svg|xml|txt|map)$/i.test(parsed.path) ? bytes.toString("utf8") : undefined;
    files.push({ path: parsed.path, size: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), text });
  }
  return { outcome: await commitBuildRelease(demo, releaseId, files, "ai") };
}

// ── Serving the dev server behind the gate ────────────────────────────────

async function startServing(demo: DemoRecord, session: Session): Promise<void> {
  if (session.state.serving) return;
  await writeSandboxFiles(session.credentials, session.sessionId, "/vercel", [{ path: "dg-gate.mjs", content: Buffer.from(WORKSPACE_GATE_PROGRAM) }]);
  await startSandboxCommand(session.credentials, session.sessionId, {
    command: "node",
    args: [GATE_PATH],
    env: { DG_GATE_SECRET: session.state.gateSecret ?? "", DG_GATE_PORT: String(WORKSPACE_GATE_PORT), DG_DEV_PORT: String(WORKSPACE_DEV_PORT) },
  });
  const dev = demo.settings.devCommand;
  // npm/pnpm scripts take the flags after "--"; Vite reads --host/--port.
  const flags = /^(?:npm|pnpm|yarn)\s+(?:run\s+)?dev$/.test(dev.trim()) ? ` -- --host 0.0.0.0 --port ${WORKSPACE_DEV_PORT} --strictPort` : "";
  await startSandboxCommand(session.credentials, session.sessionId, {
    command: "bash",
    args: ["-lc", `cd ${WORKSPACE_DIR} && ${dev}${flags} > /tmp/dg-dev.log 2>&1`],
    env: { PORT: String(WORKSPACE_DEV_PORT), HOST: "0.0.0.0" },
  });
  session.state.serving = true;
  await writeWorkspaceState(demo.contentId, session.state);
}

// ── Keeping it alive while tools are active ───────────────────────────────

async function touch(demo: DemoRecord, session: Session): Promise<void> {
  const now = Date.now();
  const startedAt = session.state.startedAt ? Date.parse(session.state.startedAt) : now;
  // Never past the 2-hour ceiling; otherwise 10 more minutes from now.
  const ceiling = startedAt + WORKSPACE_MAX_SESSION_MS;
  const wanted = Math.min(now + WORKSPACE_VM_TIMEOUT_MS, ceiling);
  const currentTimeoutAt = Date.parse(session.state.lastActivityAt ?? session.state.startedAt ?? new Date(now).toISOString()) + WORKSPACE_VM_TIMEOUT_MS;
  if (wanted > currentTimeoutAt) {
    await extendSessionTimeout(session.credentials, session.sessionId, wanted - currentTimeoutAt).catch(() => undefined);
  }
  session.state.lastActivityAt = new Date(now).toISOString();
  await writeWorkspaceState(demo.contentId, session.state);
}

/**
 * The owner is LOOKING at the dev server through the draft: that counts as
 * activity, so the idle sweep doesn't pause it mid-look. At most once a
 * minute; never starts or resumes anything.
 */
export async function keepAliveFromDraft(demo: DemoRecord): Promise<void> {
  const state = demo.settings.workspace;
  if (!state.sessionId) return;
  const last = Date.parse(state.lastActivityAt ?? state.startedAt ?? "");
  if (Number.isFinite(last) && Date.now() - last < 60_000) return;
  const credentials = await resolveSandboxAuth();
  if (!credentials) return;
  await touch(demo, { credentials, sessionId: state.sessionId, phase: "running", firstStart: false, rebuilt: false, pausedOther: [], state: { ...state } });
}

// ── The tool's entry point ────────────────────────────────────────────────

export interface WorkspaceRunInput {
  command?: string;
  timeoutSeconds?: number;
  /** Publish `<outputDir>/` as a release (after the command, if it succeeded). */
  publish?: boolean;
  /** Start the dev server behind the gate: the garden's draft then shows it live. */
  serve?: boolean;
  /** Pause the session now. */
  stop?: boolean;
}

export interface WorkspaceRunResult {
  error?: string;
  phase: WorkspacePhase;
  firstStart?: boolean;
  rebuilt?: boolean;
  pausedOther?: string[];
  pushed?: { written: number; removed: number };
  command?: { exitCode: number; stdout: string; stderr: string; seconds: number };
  pulled?: PullReport;
  published?: PublishOutcome;
  publishError?: string;
  serving?: boolean;
}

function tail(text: string): string {
  return text.length > WORKSPACE_OUTPUT_TAIL ? `…(earlier output cut)\n${text.slice(-WORKSPACE_OUTPUT_TAIL)}` : text;
}

export async function runInWorkspace(demo: DemoRecord, userId: string, input: WorkspaceRunInput): Promise<WorkspaceRunResult> {
  if (input.stop) {
    const stopped = await stopWorkspace(demo.contentId, "asked to");
    return { phase: stopped ? "paused" : (await readWorkspaceState(demo.contentId)).created ? "paused" : "none" };
  }
  const command = input.command?.trim();
  if (!command && !input.publish && !input.serve) {
    const state = await readWorkspaceState(demo.contentId);
    return { phase: state.sessionId ? "running" : state.created ? "paused" : "none" };
  }
  if (command && looksLikeDevServer(command)) {
    return { phase: "none", error: "That starts a server that never exits. Use {serve: true} instead: it runs the demo's dev command in the background and the garden's draft shows it." };
  }
  const available = await workspaceAvailability();
  if (!available.ok) return { phase: "none", error: `The cloud workspace isn't available: ${available.reason}.` };

  const lease = await consumeRateLimit({ key: `demo-workspace:${demo.contentId}`, limit: 1, windowSeconds: 5, quiet: true });
  if (!lease.ok) return { phase: "running", error: "Another command for this demo is starting; wait a few seconds and try again." };

  // Dependency trust (§16.2), before any VM time is spent: the demo's own pnpm
  // settings carry the managed block (it's an ordinary file, so it travels with
  // the folder), and an untrusted package in package.json means nothing runs.
  const source = await planDemoSite(demo);
  const pnpmWorkspace = await managedPnpmWorkspace(demo, source);
  if (pnpmWorkspace !== null) await writeDemoFiles(demo, [{ path: PNPM_WORKSPACE_FILE, content: pnpmWorkspace }]);
  if (command || input.serve) {
    const refusal = await commandDependencyRefusal(demo, source);
    if (refusal) return { phase: "none", error: refusal };
  }

  const session = await ensureSession(demo, userId);
  const result: WorkspaceRunResult = {
    phase: session.phase,
    firstStart: session.firstStart,
    rebuilt: session.rebuilt,
    pausedOther: session.pausedOther,
  };
  try {
    result.pushed = await pushChanges(demo, session);
    let succeeded = true;
    if (command) {
      const timeoutMs = Math.min(WORKSPACE_COMMAND_MAX_MS, Math.max(10, input.timeoutSeconds ?? WORKSPACE_COMMAND_MAX_MS / 1000) * 1000);
      const started = Date.now();
      const ran = await runSandboxCommand(session.credentials, session.sessionId, {
        command: "bash",
        args: ["-lc", `touch ${MARKER} && sleep 1 && cd ${WORKSPACE_DIR} && ${command}`],
        timeoutMs,
      });
      result.command = { exitCode: ran.exitCode, stdout: tail(ran.stdout), stderr: tail(ran.stderr), seconds: Math.round((Date.now() - started) / 1000) };
      succeeded = ran.exitCode === 0;
      result.pulled = await pullChanges(demo, session, demo.settings.outputDir);
    }
    if (input.publish) {
      if (!succeeded) result.publishError = "Not published: the command failed.";
      else {
        const published = await publishFromWorkspace(demo, session, demo.settings.outputDir);
        result.published = published.outcome;
        result.publishError = published.error;
      }
    }
    if (input.serve) {
      await startServing(demo, session);
      result.serving = true;
    }
  } finally {
    await touch(demo, session).catch(() => undefined);
  }
  return result;
}
