/**
 * May this demo be served right now? Asked on EVERY request, not by a job.
 *
 * Expiry is derived (`now > expiresAt`), never stored as a status. Nothing has
 * to run for a demo to expire, and nothing is deleted: extending the date
 * brings it back.
 *
 * Pure — no Prisma, no React. Pinned by `pnpm demos:host:check`.
 */

export type DemoStatus = "draft" | "live" | "paused";
export const DEMO_STATUSES: DemoStatus[] = ["draft", "live", "paused"];

export type DemoUnservableReason = "unpublished" | "paused" | "expired" | "disabled";

export interface DemoServabilityInput {
  status: string;
  expiresAt: Date | null;
  currentReleaseId: string | null;
}

export interface DemoServability {
  servable: boolean;
  reason?: DemoUnservableReason;
}

export function isDemoExpired(expiresAt: Date | null, now: Date): boolean {
  return expiresAt !== null && now.getTime() >= expiresAt.getTime();
}

/**
 * The public, live site. `disabled` is the global kill switch
 * (`LIVE_DEMOS_DISABLED`), checked first so one flag stops every demo.
 */
export function demoServability(demo: DemoServabilityInput, now: Date, disabled = false): DemoServability {
  if (disabled) return { servable: false, reason: "disabled" };
  if (demo.status === "paused") return { servable: false, reason: "paused" };
  if (demo.status !== "live" || !demo.currentReleaseId) return { servable: false, reason: "unpublished" };
  if (isDemoExpired(demo.expiresAt, now)) return { servable: false, reason: "expired" };
  return { servable: true };
}

/**
 * The owner's draft preview. Only the token's own expiry applies: the owner
 * may preview a paused or expired demo, and preview while the global switch
 * is off (that switch protects the public).
 */
export function draftTokenUsable(token: { expiresAt: Date } | null, now: Date): boolean {
  return token !== null && now.getTime() < token.expiresAt.getTime();
}

/** What the sidebar shows: the stored status, unless time has expired it. */
export function effectiveDemoStatus(demo: { status: string; expiresAt: Date | null }, now: Date): DemoStatus | "expired" {
  if (demo.status === "live" && isDemoExpired(demo.expiresAt, now)) return "expired";
  return (DEMO_STATUSES as string[]).includes(demo.status) ? (demo.status as DemoStatus) : "draft";
}
