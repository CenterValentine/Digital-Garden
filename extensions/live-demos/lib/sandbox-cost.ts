/**
 * What a Vercel Sandbox session costs, and the monthly wall (LIVE-DEMOS-PLAN
 * §14.6, D19). Every session DG starts is written to the SandboxUsage ledger
 * with this estimate; the wall refuses new sessions once the month's ledger
 * reaches the cap. It is an ESTIMATE on purpose — conservative where Vercel's
 * report is missing — because it decides whether to start paid work.
 *
 * Pure. Pinned by `pnpm demos:tools:check`.
 */

/** Pro pricing, Vercel docs 2026-12-06 (`iad1`; `sfo1` is the same tier). */
export const SANDBOX_PRICES = {
  /** Provisioned memory, idle included, per GB-hour. */
  memoryGbHour: 0.0212,
  /** Active CPU, per vCPU-hour. */
  activeCpuHour: 0.128,
  /** Per sandbox creation (a fork is a creation). */
  creation: 0.6 / 1_000_000,
  /** Memory is billed for at least this long per session. */
  minimumBilledMs: 60_000,
} as const;

/** The hard wall (D19): no new sandbox session once the month reaches it. */
export const SANDBOX_MONTHLY_CAP_USD = 5;
/**
 * The owner is emailed when the month crosses each of these fractions of the
 * cap. (The wall itself refuses a session ~1¢ short of the cap, so "100%" is
 * announced by the refusal alert instead — once a day while it holds.)
 */
export const SANDBOX_ALERT_FRACTIONS = [0.5, 0.9] as const;

/** What one render is expected to cost, for the "would this cross the wall?" check. */
export const ESTIMATED_RENDER_COST_USD = 0.01;

export interface SandboxSessionReport {
  durationMs: number;
  memoryMb: number;
  vcpus: number;
  /** Reported by Vercel once the VM stops; missing → assume every vCPU was busy the whole time. */
  activeCpuMs?: number;
}

export function sandboxSessionCostUsd(report: SandboxSessionReport): number {
  const billedMs = Math.max(report.durationMs, SANDBOX_PRICES.minimumBilledMs);
  const memory = (report.memoryMb / 1024) * (billedMs / 3_600_000) * SANDBOX_PRICES.memoryGbHour;
  const cpuMs = report.activeCpuMs ?? report.durationMs * report.vcpus;
  const cpu = (cpuMs / 3_600_000) * SANDBOX_PRICES.activeCpuHour;
  return memory + cpu + SANDBOX_PRICES.creation;
}

export function usdToMicro(usd: number): number {
  return Math.ceil(usd * 1_000_000);
}

export function microToUsd(micro: number): number {
  return micro / 1_000_000;
}

/** The ledger month is the UTC calendar month. */
export function sandboxMonthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** May a new session start, given what the month has spent so far? */
export function sandboxWallAllows(spentUsd: number, capUsd = SANDBOX_MONTHLY_CAP_USD): boolean {
  return spentUsd + ESTIMATED_RENDER_COST_USD <= capUsd;
}

/** Fractions of the cap this session's spend crossed (each alert fires once per month). */
export function crossedSandboxAlerts(beforeUsd: number, afterUsd: number, capUsd = SANDBOX_MONTHLY_CAP_USD): number[] {
  return SANDBOX_ALERT_FRACTIONS.filter((f) => beforeUsd < f * capUsd && afterUsd >= f * capUsd);
}

export function formatUsd(usd: number): string {
  return usd < 0.01 && usd > 0 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}
