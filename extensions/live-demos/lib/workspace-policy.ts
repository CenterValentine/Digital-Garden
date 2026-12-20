/**
 * The cloud workspace's rules (LIVE-DEMOS-PLAN §14.5, §14.6, §14.8), as data
 * and pure decisions, so the tool, the cleanup cron, the Live Demo tab and the
 * gate all read the same numbers.
 *
 * Pure. Pinned by `pnpm demos:tools:check`.
 */

import { SANDBOX_PRICES, sandboxSessionCostUsd } from "./sandbox-cost";
import type { DemoWorkspaceState } from "./demo-settings";

export const WORKSPACE_VCPUS = 2;
export const WORKSPACE_MEMORY_MB = WORKSPACE_VCPUS * 2048;
/** No tool call for this long → the cron pauses the session (§14.8 "pauses after 5 idle min"). */
export const WORKSPACE_IDLE_MS = 5 * 60_000;
/** Vercel stops the VM by itself this long after the last extension (layer 1: DG crashing can't leak it). */
export const WORKSPACE_VM_TIMEOUT_MS = 10 * 60_000;
/** A session never runs longer than this; the next command resumes a fresh one in seconds. */
export const WORKSPACE_MAX_SESSION_MS = 2 * 60 * 60_000;
/** Unused this long, the snapshot expires and the next start rebuilds packages (1–2 min). */
export const WORKSPACE_SNAPSHOT_EXPIRATION_MS = 3 * 24 * 60 * 60_000;
/** One command's ceiling inside a tool call. */
export const WORKSPACE_COMMAND_MAX_MS = 5 * 60_000;
/** The gate listens here; the dev server behind it. */
export const WORKSPACE_GATE_PORT = 3000;
export const WORKSPACE_DEV_PORT = 5173;
/** The demo's files live here inside the VM (the sandbox user's home is /vercel). */
export const WORKSPACE_DIR = "/vercel/demo";
/**
 * Egress (§16.1, D40): deny-by-default, only the npm registry. A package that
 * phones home — or tries to reach DG's hosts — gets no route. The base and
 * every fork start with it; a resumed sandbox gets it re-applied first.
 */
export const WORKSPACE_NETWORK_POLICY: { mode: "custom"; allowedDomains: string[] } = {
  mode: "custom",
  allowedDomains: ["registry.npmjs.org"],
};

/** Output kept in a tool result, from the end (errors are at the end). */
export const WORKSPACE_OUTPUT_TAIL = 6000;

export function workspaceSandboxName(demoId: string): string {
  return `demo-${demoId}`;
}

/** The demo id a workspace sandbox belongs to, or null for any other sandbox. */
export function demoIdOfWorkspace(name: string): string | null {
  const match = /^demo-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(name);
  return match ? match[1].toLowerCase() : null;
}

export interface WorkspaceClock {
  startedAt?: string;
  lastActivityAt?: string;
}

/** Why the cron should stop a running session now, or null to leave it. */
export function workspaceStopReason(clock: WorkspaceClock, now: number): "idle" | "max-duration" | null {
  const started = clock.startedAt ? Date.parse(clock.startedAt) : NaN;
  const active = clock.lastActivityAt ? Date.parse(clock.lastActivityAt) : started;
  if (Number.isFinite(started) && now - started >= WORKSPACE_MAX_SESSION_MS) return "max-duration";
  if (!Number.isFinite(active) || now - active >= WORKSPACE_IDLE_MS) return "idle";
  return null;
}

/**
 * What a session still running has cost so far, charged as if every vCPU
 * were busy (the ledger only learns the truth at stop). The wall counts this
 * so a long session can't run past the cap unseen (§14.6 layer 3).
 */
export function runningWorkspaceCostUsd(clock: WorkspaceClock, now: number): number {
  const started = clock.startedAt ? Date.parse(clock.startedAt) : NaN;
  if (!Number.isFinite(started)) return 0;
  const durationMs = Math.max(0, now - started);
  return sandboxSessionCostUsd({ durationMs, memoryMb: WORKSPACE_MEMORY_MB, vcpus: WORKSPACE_VCPUS });
}

/** About what one idle minute costs (memory is billed idle too). */
export const WORKSPACE_IDLE_USD_PER_MINUTE = (WORKSPACE_MEMORY_MB / 1024) * (SANDBOX_PRICES.memoryGbHour / 60);

export type WorkspacePhase = "running" | "started" | "resumed" | "paused" | "none";

/**
 * The first line of EVERY cloud-workspace tool result (§14.8), so the AI can
 * always tell the user what is running and what it costs them in time.
 */
export function workspaceStatusLine(phase: WorkspacePhase): string {
  const rules = `pauses after ${WORKSPACE_IDLE_MS / 60_000} idle min · max ${WORKSPACE_MAX_SESSION_MS / 3_600_000} h · files saved to the garden after every step · packages cached ${WORKSPACE_SNAPSHOT_EXPIRATION_MS / 86_400_000} days`;
  switch (phase) {
    case "started":
      return `Cloud session: started · ${rules}`;
    case "resumed":
      return `Cloud session: resumed · ${rules}`;
    case "running":
      return `Cloud session: running · ${rules}`;
    case "paused":
      return "Cloud session: paused · nothing is running or billed · the next garden_demo_run resumes it in seconds";
    default:
      return "Cloud session: none yet · garden_demo_run starts one when a command has to run";
  }
}

/** Relayed to the user once, when a demo's workspace is first created (§14.8). */
export const WORKSPACE_FIRST_START_MESSAGE =
  "Tell the user, briefly: this demo now has a cloud workspace. Their work is saved to the garden after every step. " +
  `The workspace pauses after ${WORKSPACE_IDLE_MS / 60_000} idle minutes and runs at most ${WORKSPACE_MAX_SESSION_MS / 3_600_000} hours at a time; resuming takes seconds. ` +
  `If it goes unused for ${WORKSPACE_SNAPSHOT_EXPIRATION_MS / 86_400_000} days, installed packages are dropped and the next start takes 1–2 minutes to reinstall them. ` +
  "On a Mac, working in the demo's Finder folder needs no cloud workspace at all.";

/** The commands a workspace runs in the background: never as a plain `garden_demo_run` command. */
export function looksLikeDevServer(command: string): boolean {
  return /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|preview)\b|\bvite(?:\s|$)(?!build)|\bnext\s+dev\b/.test(command);
}

/** For the Live Demo tab and the draft host. */
export interface WorkspaceView {
  state: "running" | "paused" | "none";
  startedAt: string | null;
  lastActivityAt: string | null;
  serving: boolean;
}

export function workspaceView(state: DemoWorkspaceState): WorkspaceView {
  return {
    state: state.sessionId ? "running" : state.created ? "paused" : "none",
    startedAt: state.startedAt ?? null,
    lastActivityAt: state.lastActivityAt ?? null,
    serving: Boolean(state.sessionId && state.serving),
  };
}

// ── Vercel's budget webhook (§14.6 layer 5) ───────────────────────────────

/**
 * Vercel sends `budget.reached` at 50%, 75% and 100% of a budget, then at
 * every 100% step past it. Only 100% and up switches sandbox work off; the
 * earlier alerts are Vercel's own notifications and DG's ledger emails.
 */
export const SPEND_WEBHOOK_TRIP_PERCENT = 100;

export interface SpendAlert {
  /** Switch sandbox work off. */
  trip: boolean;
  thresholdPercent: number | null;
  currentSpend: number | null;
  budgetAmount: number | null;
  scopeName: string | null;
}

/**
 * Reads a signed `budget.reached` body: `{type, payload: {thresholdPercent,
 * currentSpend, budgetAmount, scopeName, …}}`. A body without a threshold
 * (an older format, or one we can't read) trips: a tripwire that can't tell
 * fails toward stopping the machines, never toward leaving them running.
 */
export function readSpendAlert(raw: string): SpendAlert {
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // unreadable → trips below
  }
  const root = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const inner = root.payload && typeof root.payload === "object" ? (root.payload as Record<string, unknown>) : root;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const thresholdPercent = num(inner.thresholdPercent);
  return {
    trip: thresholdPercent === null || thresholdPercent >= SPEND_WEBHOOK_TRIP_PERCENT,
    thresholdPercent,
    currentSpend: num(inner.currentSpend),
    budgetAmount: num(inner.budgetAmount),
    scopeName: typeof inner.scopeName === "string" ? inner.scopeName : null,
  };
}
