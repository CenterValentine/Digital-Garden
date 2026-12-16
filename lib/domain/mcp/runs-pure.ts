/**
 * Charter runs reported phase by phase (MCP-APPS-PLAN §5.2, "Way A").
 *
 * An outside agent (ChatGPT, Claude) runs a charter with its OWN model and the
 * garden's tools. Today the garden hears about the run once, at the end
 * (`garden_record_sitting`), so a chat that dies at phase 3 leaves no trace and
 * the next chat starts over. `garden_record_phase` is the status model of MCP
 * Tasks (working / waiting / done / failed, with an expiry) as an ordinary tool
 * call — it is not a protocol task, because the garden isn't doing the work.
 *
 * The record is short-lived Redis state, not a table: it exists to be resumed
 * or to lapse. `garden_record_sitting` stays the closing call and the only
 * place totals are added.
 *
 * Pure (no server imports) so `pnpm mcp:runs:check` can run every branch.
 */

/** An abandoned run lapses this long after its last report. */
export const RUN_TTL_SECONDS = 2 * 60 * 60;
/** A finished run lingers briefly so a status read can say how it ended. */
export const RUN_FINISHED_TTL_SECONDS = 30 * 60;

export const RUN_STATUSES = ["working", "waiting", "done", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const MAX_NOTE_CHARS = 280;
export const MAX_QUEST_CHARS = 120;
export const MAX_CLIENT_CHARS = 60;

export interface RunRecord {
  charterId: string;
  charterTitle: string;
  quest: string;
  /** 1-based index of the phase the agent is on (or finished). */
  phase: number;
  phaseTotal: number;
  status: RunStatus;
  note?: string;
  startedAt: string;
  updatedAt: string;
  expiresAt: string;
  /** Who is running it, as the token names itself ("ChatGPT"); never a person. */
  client: string;
}

export function isRunStatus(value: unknown): value is RunStatus {
  return typeof value === "string" && (RUN_STATUSES as readonly string[]).includes(value);
}

export function runIsFinished(status: RunStatus): boolean {
  return status === "done" || status === "failed";
}

export function runTtlSeconds(status: RunStatus): number {
  return runIsFinished(status) ? RUN_FINISHED_TTL_SECONDS : RUN_TTL_SECONDS;
}

/** Null when fine; otherwise the sentence the agent should read. */
export function validatePhase(phase: unknown, total: number): string | null {
  if (typeof phase !== "number" || !Number.isInteger(phase)) return "phase must be a whole number: the position (starting at 1) of the phase you are on.";
  if (total < 1) return "This charter has no phases to report against.";
  if (phase < 1 || phase > total) return `phase must be between 1 and ${total} — this charter has ${total} phase${total === 1 ? "" : "s"}.`;
  return null;
}

/** A run still worth continuing: reported recently, not finished. */
export function runIsLive(run: RunRecord, now: Date): boolean {
  return !runIsFinished(run.status) && new Date(run.expiresAt).getTime() > now.getTime();
}

function clean(text: string | undefined, max: number): string {
  return (text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * The record after a report. A report on the SAME quest continues the run
 * (`startedAt` kept) unless the previous one finished or lapsed; any other
 * report starts a new run.
 */
export function nextRun(
  previous: RunRecord | null,
  report: { charterId: string; charterTitle: string; quest: string; phase: number; phaseTotal: number; status: RunStatus; note?: string; client?: string },
  now: Date
): RunRecord {
  const quest = clean(report.quest, MAX_QUEST_CHARS);
  const continues = !!previous && previous.charterId === report.charterId && previous.quest === quest && runIsLive(previous, now);
  const note = clean(report.note, MAX_NOTE_CHARS);
  return {
    charterId: report.charterId,
    charterTitle: report.charterTitle,
    quest,
    phase: report.phase,
    phaseTotal: report.phaseTotal,
    status: report.status,
    ...(note ? { note } : {}),
    startedAt: continues ? previous.startedAt : now.toISOString(),
    updatedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + runTtlSeconds(report.status) * 1000).toISOString(),
    client: clean(report.client, MAX_CLIENT_CHARS) || "An AI",
  };
}

function clock(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")} UTC`;
}

/**
 * The line a charter read carries when a run is waiting to be continued. Empty
 * when there is nothing to continue — a finished or lapsed run says nothing.
 */
export function describeRun(run: RunRecord | null, now: Date): string {
  if (!run || !runIsLive(run, now)) return "";
  const waiting = run.status === "waiting" ? " and is waiting on the user" : "";
  const note = run.note ? ` Last note: "${run.note}".` : "";
  return `A run of this charter ("${run.quest}") by ${run.client} reached phase ${run.phase} of ${run.phaseTotal}${waiting} (started ${clock(run.startedAt)}, last reported ${clock(run.updatedAt)}, lapses ${clock(run.expiresAt)}).${note} Continue it from phase ${run.phase} — report each phase with garden_record_phase — or start over by reporting phase 1.`;
}

/** The receipt `garden_record_phase` returns, so the agent sees what the garden now believes. */
export function describeReport(run: RunRecord): string {
  const where = `phase ${run.phase} of ${run.phaseTotal}`;
  if (run.status === "done") return `Recorded: "${run.charterTitle}" — ${where} done. Close the run with garden_record_sitting.`;
  if (run.status === "failed") return `Recorded: "${run.charterTitle}" stopped at ${where}. A later run can start over from phase 1.`;
  const waiting = run.status === "waiting" ? " (waiting on the user)" : "";
  return `Recorded: "${run.charterTitle}" is on ${where}${waiting}. The record lapses ${Math.round(RUN_TTL_SECONDS / 60)} minutes after your last report; report the next phase to keep it.`;
}

/** The Redis key, namespaced by the database fingerprint the caller passes (`syncKeyPrefix()`). */
export function runKey(prefix: string, userId: string, charterId: string): string {
  return `${prefix}:run:${userId}:${charterId}`;
}

/** Parse what Redis returned; anything malformed is "no run", never a crash. */
export function parseRun(raw: string | null | undefined): RunRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<RunRecord>;
    if (
      typeof value.charterId !== "string" || typeof value.charterTitle !== "string" || typeof value.quest !== "string" ||
      typeof value.phase !== "number" || typeof value.phaseTotal !== "number" || !isRunStatus(value.status) ||
      typeof value.startedAt !== "string" || typeof value.updatedAt !== "string" || typeof value.expiresAt !== "string" || typeof value.client !== "string"
    ) {
      return null;
    }
    return value as RunRecord;
  } catch {
    return null;
  }
}
