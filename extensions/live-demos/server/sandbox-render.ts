import "server-only";

/**
 * The Vercel Sandbox render backend for garden_demo_render (D25): a headless
 * Chromium in a short-lived VM, for when no render service answers. Off
 * unless the owner switches it on in the admin panel
 * (`liveDemos.sandboxRender`), and inside the monthly sandbox wall.
 *
 * Shape (measured 2026-12-07: ~4.5 s and ~$0.002 per render):
 *  - ONE base sandbox, `dg-render-base`, holds Playwright + its Chromium in a
 *    snapshot that never expires (≈1 GB, cents a month). Built once, in the
 *    background, the first time a render needs it — or when RENDER_BASE_RECIPE
 *    changes.
 *  - Every render FORKS the base into its own non-persistent VM, runs the
 *    Playwright program, and stops it. Concurrent renders never share a VM,
 *    so one render's stop can't kill another, and nothing is snapshotted.
 *  - Every session — fork or base build — goes to the SandboxUsage ledger.
 *
 * The sandbox image (SDK v5) is Ubuntu 26.04, which Playwright 1.60 can't
 * install a browser for. So the base installs Google Chrome's own .deb (apt
 * brings its libraries) and Playwright drives it via `executablePath`, with
 * no Playwright browser download. (SDK v2's image was Amazon Linux — a recipe
 * is tied to the image, hence RENDER_BASE_RECIPE.)
 *
 * Credentials: DEMO_SANDBOX_TOKEN + DEMO_SANDBOX_TEAM_ID +
 * DEMO_SANDBOX_PROJECT_ID put the VMs in a dedicated project (D16:
 * `dg-sandboxes`). Without them the SDK falls back to the deployment's own
 * OIDC token, i.e. DG's own project.
 */

import { after } from "next/server";
import type { Sandbox } from "@vercel/sandbox";
import { logger } from "@/lib/core/logger";
import { consumeRateLimit } from "@/lib/infrastructure/rate-limiting/service";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { PLAYWRIGHT_RENDER_CODE, type RawDemoRender } from "../lib/render-result";
import { checkSandboxWall, recordSandboxUsage, type SandboxPurpose } from "./sandbox-ledger";

export const RENDER_BASE_NAME = "dg-render-base";
/** Bump to rebuild the base (Playwright upgrade, new system libraries). */
export const RENDER_BASE_RECIPE = "ubuntu-chrome-pw-1.60.0.r1";
const PLAYWRIGHT_VERSION = "1.60.0";
const REGION = "sfo1";
const VCPUS = 2;
/** Under the sandbox user's home (`/vercel`); `/vercel/sandbox` doesn't exist on this image. */
const WORKDIR = "/vercel/render";
const CHROME_PATH = "/usr/bin/google-chrome";
/** Vercel stops a render VM after this even if DG never does. */
const RENDER_VM_TIMEOUT_MS = 2 * 60_000;
const BASE_BUILD_TIMEOUT_MS = 10 * 60_000;

interface SandboxCredentials {
  token: string;
  teamId: string;
  projectId: string;
}

function explicitCredentials(): SandboxCredentials | null {
  const token = process.env.DEMO_SANDBOX_TOKEN;
  const teamId = process.env.DEMO_SANDBOX_TEAM_ID;
  const projectId = process.env.DEMO_SANDBOX_PROJECT_ID;
  return token && teamId && projectId ? { token, teamId, projectId } : null;
}

/** Can this server reach Vercel Sandbox at all? */
export function sandboxCredentialsAvailable(): boolean {
  return Boolean(explicitCredentials() || process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL);
}

function creds(): Partial<SandboxCredentials> {
  return explicitCredentials() ?? {};
}

/** Flat on purpose: with `strict: false`, tsc can't narrow a union on `ok`. */
export interface SandboxRenderAvailability {
  ok: boolean;
  /** Why not, when `ok` is false. */
  reason?: string;
}

/** Is the sandbox backend switched on, reachable and inside the wall? */
export async function sandboxRenderAvailability(): Promise<SandboxRenderAvailability> {
  if (!(await getPlatformSetting("liveDemos.sandboxRender"))) {
    return { ok: false, reason: "sandbox rendering is switched off in the admin panel" };
  }
  if (!sandboxCredentialsAvailable()) {
    return { ok: false, reason: "this server has no Vercel Sandbox credentials (DEMO_SANDBOX_TOKEN)" };
  }
  const wall = await checkSandboxWall();
  if (!wall.allowed) {
    return { ok: false, reason: `this month's sandbox budget ($${wall.capUsd}) is used up` };
  }
  return { ok: true };
}

/**
 * The SDK loads on first use, not at import: every route that imports the
 * render chain would otherwise pull it (and undici, tar-stream, …) into its
 * graph. It is also in next.config's serverExternalPackages, so Turbopack
 * leaves it in node_modules instead of bundling it (the 8 GB Vercel builder
 * runs out of memory easily — PR #343's first preview did).
 */
function sdk(): Promise<typeof import("@vercel/sandbox")> {
  return import("@vercel/sandbox");
}

function isNotFound(error: unknown): boolean {
  // Duck-typed: an APIError carries the HTTP response (no SDK import needed here).
  const response = (error as { response?: { status?: number } } | null)?.response;
  return response?.status === 404;
}

/** "ready" | "missing" | "stale" — without starting (and paying for) a session. */
export async function renderBaseState(): Promise<"ready" | "missing" | "stale"> {
  try {
    const { Sandbox } = await sdk();
    const base = await Sandbox.get({ ...creds(), name: RENDER_BASE_NAME, resume: false });
    return base.tags?.recipe === RENDER_BASE_RECIPE && base.currentSnapshotId ? "ready" : "stale";
  } catch (error) {
    if (isNotFound(error)) return "missing";
    throw error;
  }
}

async function stopAndRecord(
  sandbox: Sandbox,
  startedAt: number,
  entry: { purpose: SandboxPurpose; userId?: string; demoId?: string; outcome: "ok" | "failed" },
): Promise<void> {
  let report: { durationMs: number; memoryMb: number; vcpus: number; activeCpuMs?: number; estimated: boolean };
  try {
    const stopped = await sandbox.stop();
    report = {
      durationMs: stopped.duration ?? Date.now() - startedAt,
      memoryMb: stopped.memory ?? VCPUS * 2048,
      vcpus: stopped.vcpus ?? VCPUS,
      activeCpuMs: sandbox.activeCpuUsageMs,
      estimated: stopped.duration === undefined || sandbox.activeCpuUsageMs === undefined,
    };
  } catch {
    // The VM's own timeout still stops it; charge the worst case up to that.
    report = { durationMs: RENDER_VM_TIMEOUT_MS, memoryMb: VCPUS * 2048, vcpus: VCPUS, estimated: true };
  }
  await recordSandboxUsage({ ...entry, ...report });
}

async function sh(sandbox: Sandbox, script: string, sudo = false): Promise<void> {
  const result = await sandbox.runCommand({ cmd: "bash", args: ["-lc", `set -euo pipefail; ${script}`], sudo });
  if (result.exitCode !== 0) {
    const err = (await result.stderr()).trim().split("\n").slice(-3).join(" ");
    throw new Error(`base build step exited ${result.exitCode}: ${err.slice(0, 300)}`);
  }
}

/** Build (or rebuild) the base: Google Chrome from its .deb, then Playwright. ~1 min. */
export async function buildRenderBase(): Promise<void> {
  const state = await renderBaseState();
  if (state === "ready") return;
  const { Sandbox } = await sdk();
  if (state === "stale") {
    const old = await Sandbox.get({ ...creds(), name: RENDER_BASE_NAME, resume: false });
    await old.delete({ deleteOrphanSnapshots: true });
  }
  const startedAt = Date.now();
  const base = await Sandbox.create({
    ...creds(),
    name: RENDER_BASE_NAME,
    region: REGION,
    resources: { vcpus: VCPUS },
    timeout: BASE_BUILD_TIMEOUT_MS,
    persistent: true,
    snapshotExpiration: 0,
    keepLastSnapshots: { count: 1, expiration: 0 },
    tags: { purpose: "demo-render-base", recipe: "building" },
  });
  let outcome: "ok" | "failed" = "failed";
  try {
    await sh(
      base,
      "cd /tmp && curl -fsSLO https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ./google-chrome-stable_current_amd64.deb && rm google-chrome-stable_current_amd64.deb",
      true,
    );
    await sh(
      base,
      `mkdir -p ${WORKDIR} && cd ${WORKDIR} && npm init -y >/dev/null && PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --no-audit --no-fund @playwright/test@${PLAYWRIGHT_VERSION}`,
    );
    await base.update({ tags: { purpose: "demo-render-base", recipe: RENDER_BASE_RECIPE } });
    outcome = "ok";
  } finally {
    // Stopping a persistent sandbox snapshots it — that snapshot IS the base.
    await stopAndRecord(base, startedAt, { purpose: "render-base", outcome });
  }
}

/** Start building the base after the response, at most once per 10 minutes across all instances. */
async function scheduleBaseBuild(): Promise<void> {
  const lease = await consumeRateLimit({ key: "sandbox-render-base-build", limit: 1, windowSeconds: 600, quiet: true });
  if (!lease.ok) return;
  const build = async () => {
    try {
      await buildRenderBase();
    } catch (error) {
      logger.error({ layer: "external", event: "sandbox_render:base_build_failed", summary: "couldn't build the sandbox render base", error });
    }
  };
  try {
    after(build);
  } catch {
    // Outside a request (a script, a cron) there is no `after`; just run it.
    void build();
  }
}

export interface SandboxRenderContext {
  url: string;
  width: number;
  height: number;
  fullPage: boolean;
  maxHeight: number;
  timeoutMs: number;
}

export class SandboxRenderNotReady extends Error {}

/**
 * Render one page in a fresh fork of the base. Throws SandboxRenderNotReady
 * when the base is missing or stale (and starts building it in the background).
 */
export async function renderInSandbox(
  context: SandboxRenderContext,
  entry: { userId: string; demoId: string },
): Promise<RawDemoRender> {
  if ((await renderBaseState()) !== "ready") {
    await scheduleBaseBuild();
    throw new SandboxRenderNotReady(
      "the sandbox browser is being set up for its first use (about 2 minutes) — try garden_demo_render again shortly",
    );
  }
  const { Sandbox } = await sdk();
  const startedAt = Date.now();
  const vm = await Sandbox.fork({
    ...creds(),
    sourceSandbox: RENDER_BASE_NAME,
    persistent: false,
    timeout: RENDER_VM_TIMEOUT_MS,
    tags: { purpose: "demo-render" },
  });
  let outcome: "ok" | "failed" = "failed";
  try {
    const result = await vm.runCommand({
      cmd: "node",
      args: ["--input-type=module", "-e", PLAYWRIGHT_RENDER_CODE],
      cwd: WORKDIR,
      // The draft address is a credential: it lives only in this VM's env for one command.
      env: { DEMO_RENDER_CONTEXT: JSON.stringify(context), DEMO_RENDER_CHROME: CHROME_PATH },
    });
    if (result.exitCode !== 0) {
      const err = (await result.stderr()).trim().split("\n").find((line) => line.trim()) ?? `exit ${result.exitCode}`;
      throw new Error(`the sandbox browser failed: ${err.slice(0, 200)}`);
    }
    const raw = JSON.parse(await result.stdout()) as RawDemoRender;
    outcome = "ok";
    return raw;
  } finally {
    await stopAndRecord(vm, startedAt, { purpose: "demo-render", outcome, ...entry });
  }
}
