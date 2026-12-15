/**
 * Charter-run gate (MCP-APPS-PLAN §5.2, Way A): `garden_record_phase` stamps a
 * short-lived run record so a chat that dies at phase 3 leaves a resumable
 * trace — and it must never become a second ledger, a second place content can
 * leave through, or a way past the write grant.
 *
 *   1. THE STATUS MODEL IS MCP TASKS'. working / waiting / done / failed, and
 *      the record always carries an expiry. A finished run lingers briefly;
 *      an abandoned one lapses on its own (so a dead chat can't pin a charter
 *      "in progress" forever).
 *   2. A REPORT CONTINUES ONLY ITS OWN RUN. Same charter, same quest, still
 *      live → `startedAt` kept. A different quest, a finished run or a lapsed
 *      one starts fresh. A later chat can never inherit someone else's quest.
 *   3. PHASES ARE CHECKED AGAINST THE CHARTER. Whole numbers inside 1..total;
 *      a charter without phases refuses instead of recording nonsense.
 *   4. FREE TEXT IS BOUNDED. quest, note and client are whitespace-collapsed
 *      and capped, so one chatty agent can't bloat a Redis key or the line the
 *      next agent reads.
 *   5. THE RESUME LINE SAYS NOTHING WHEN THERE IS NOTHING TO RESUME. A
 *      finished, lapsed or absent run adds no sentence to a charter read.
 *   6. REDIS KEYS ARE NAMESPACED. The key carries the database fingerprint and
 *      the user, so a dev server on the shared Upstash instance can never read
 *      or write a production run, and one user can never read another's.
 *   7. MALFORMED STATE IS "NO RUN", NEVER A CRASH.
 *   8. THE TOOL IS A WRITE, ON THE LEDGER GRANT, INSIDE REACH. Registered with
 *      the write annotations behind `garden:write-rows`, the charter must be
 *      in the token's reach (`nodeInScope`), it stores no content, and a
 *      missing Redis degrades to an honest `recorded: false`.
 *   9. THE CLOSING CALL CLEANS UP. `garden_record_sitting` clears the run, and
 *      a charter read reports it through the one helper.
 *
 * Mutation-tested at introduction; see the completion log.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_CLIENT_CHARS,
  MAX_NOTE_CHARS,
  MAX_QUEST_CHARS,
  RUN_FINISHED_TTL_SECONDS,
  RUN_STATUSES,
  RUN_TTL_SECONDS,
  describeReport,
  describeRun,
  isRunStatus,
  nextRun,
  parseRun,
  runIsFinished,
  runIsLive,
  runKey,
  runTtlSeconds,
  validatePhase,
  type RunRecord,
} from "@/lib/domain/mcp/runs-pure";

const ROOT = process.env.MCP_RUNS_ROOT || process.cwd();

let failures = 0;
function check(pass: boolean, label: string): void {
  if (!pass) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const T0 = new Date("2026-12-14T10:00:00.000Z");
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);
const CHARTER = { charterId: "c-1", charterTitle: "Weekly review", quest: "Q4 planning", phase: 1, phaseTotal: 4 };

// ── 1. The status model and the expiry ───────────────────────────────────────
check(JSON.stringify(RUN_STATUSES) === JSON.stringify(["working", "waiting", "done", "failed"]), "the statuses are MCP Tasks': working, waiting, done, failed");
check(["working", "waiting", "done", "failed"].every(isRunStatus) && !isRunStatus("cancelled") && !isRunStatus(undefined) && !isRunStatus(1), "isRunStatus accepts exactly the four");
check(!runIsFinished("working") && !runIsFinished("waiting") && runIsFinished("done") && runIsFinished("failed"), "done and failed are finished; working and waiting are not");
check(RUN_TTL_SECONDS === 7200 && RUN_FINISHED_TTL_SECONDS === 1800, "an abandoned run lapses after 2 h, a finished one lingers 30 min");
check(runTtlSeconds("working") === RUN_TTL_SECONDS && runTtlSeconds("waiting") === RUN_TTL_SECONDS, "an unfinished run gets the long expiry");
check(runTtlSeconds("done") === RUN_FINISHED_TTL_SECONDS && runTtlSeconds("failed") === RUN_FINISHED_TTL_SECONDS, "a finished run gets the short expiry");
const first = nextRun(null, { ...CHARTER, status: "working", client: "ChatGPT" }, T0);
check(first.expiresAt === new Date(T0.getTime() + RUN_TTL_SECONDS * 1000).toISOString(), "a working report expires 2 h after it is made");
check(nextRun(null, { ...CHARTER, status: "done" }, T0).expiresAt === new Date(T0.getTime() + RUN_FINISHED_TTL_SECONDS * 1000).toISOString(), "a done report expires 30 min after it is made");
check(nextRun(null, { ...CHARTER, status: "failed" }, T0).expiresAt === new Date(T0.getTime() + RUN_FINISHED_TTL_SECONDS * 1000).toISOString(), "a failed report expires 30 min after it is made");
check(runIsLive(first, minutes(119)) && !runIsLive(first, minutes(121)), "a run is live until its expiry, not after");
check(!runIsLive(nextRun(null, { ...CHARTER, status: "done" }, T0), minutes(1)), "a finished run is not live even before its expiry");
check(first.updatedAt === T0.toISOString() && first.startedAt === T0.toISOString(), "a first report stamps startedAt and updatedAt");

// ── 2. A report continues only its own run ───────────────────────────────────
const second = nextRun(first, { ...CHARTER, phase: 2, status: "working", client: "ChatGPT" }, minutes(10));
check(second.startedAt === first.startedAt && second.updatedAt === minutes(10).toISOString(), "the same quest continues the run: startedAt kept, updatedAt moved");
check(second.expiresAt === new Date(minutes(10).getTime() + RUN_TTL_SECONDS * 1000).toISOString(), "each report pushes the expiry out");
check(nextRun(first, { ...CHARTER, quest: "Something else", phase: 1, status: "working" }, minutes(10)).startedAt === minutes(10).toISOString(), "a different quest starts a new run");
check(nextRun(first, { ...CHARTER, charterId: "c-2", status: "working" }, minutes(10)).startedAt === minutes(10).toISOString(), "a different charter starts a new run");
check(nextRun(first, { ...CHARTER, phase: 2, status: "working" }, minutes(130)).startedAt === minutes(130).toISOString(), "a lapsed run is not continued");
const finished = nextRun(first, { ...CHARTER, phase: 4, status: "done" }, minutes(20));
check(nextRun(finished, { ...CHARTER, phase: 1, status: "working" }, minutes(21)).startedAt === minutes(21).toISOString(), "a finished run is not continued: the next report starts fresh");
check(nextRun(first, { ...CHARTER, quest: "  Q4   planning  ", phase: 2, status: "working" }, minutes(5)).startedAt === first.startedAt, "a quest differing only in whitespace is the same quest");

// ── 3. Phases are checked against the charter ────────────────────────────────
check(validatePhase(1, 4) === null && validatePhase(4, 4) === null, "the first and last phase are valid");
check(validatePhase(0, 4) !== null && validatePhase(5, 4) !== null && validatePhase(-1, 4) !== null, "outside 1..total refuses");
check(validatePhase(1.5, 4) !== null && validatePhase("2", 4) !== null && validatePhase(NaN, 4) !== null && validatePhase(undefined, 4) !== null, "a non-integer refuses");
check(validatePhase(1, 0) !== null && /no phases/.test(validatePhase(1, 0) ?? ""), "a charter without phases refuses, and says it has none (not a nonsense range)");
check(/between 1 and 4/.test(validatePhase(9, 4) ?? ""), "the refusal names the valid range");
check(/1 phase\b/.test(validatePhase(9, 1) ?? "") && !/1 phases/.test(validatePhase(9, 1) ?? ""), "the refusal pluralises correctly");

// ── 4. Free text is bounded ──────────────────────────────────────────────────
const noisy = nextRun(null, { ...CHARTER, quest: "q ".repeat(500), note: "n\n\n ".repeat(500), client: "c ".repeat(500), status: "working" }, T0);
check(noisy.quest.length <= MAX_QUEST_CHARS && (noisy.note ?? "").length <= MAX_NOTE_CHARS && noisy.client.length <= MAX_CLIENT_CHARS, "quest, note and client are capped");
check(!/\s{2,}|\n/.test(noisy.quest + noisy.note + noisy.client), "whitespace is collapsed (no newlines for a prompt injection to hide behind)");
check(nextRun(null, { ...CHARTER, note: "   ", status: "working" }, T0).note === undefined, "a blank note is dropped");
check(nextRun(null, { ...CHARTER, status: "working" }, T0).client === "An AI", "a missing client name falls back to \"An AI\"");

// ── 5. The resume line ───────────────────────────────────────────────────────
check(describeRun(null, T0) === "", "no run, no line");
check(describeRun(finished, minutes(21)) === "", "a finished run adds nothing to a charter read");
check(describeRun(first, minutes(200)) === "", "a lapsed run adds nothing to a charter read");
const line = describeRun(nextRun(null, { ...CHARTER, phase: 3, status: "waiting", note: "Need the Q3 numbers", client: "Claude" }, T0), minutes(30));
check(/phase 3 of 4/.test(line) && /waiting on the user/.test(line) && /Claude/.test(line) && /Q4 planning/.test(line), "the line says who, which quest, which phase and that it is waiting");
check(/Need the Q3 numbers/.test(line), "the line carries the agent's own note");
check(/garden_record_phase/.test(line) && /phase 1/.test(line), "the line tells the next agent how to continue or start over");
check(!/waiting on the user/.test(describeRun(first, minutes(1))), "a working run is not described as waiting");
check(/Close the run with garden_record_sitting/.test(describeReport(finished)), "a done receipt points at the closing call");
check(/stopped at phase 4 of 4/.test(describeReport(nextRun(null, { ...CHARTER, phase: 4, status: "failed" }, T0))), "a failed receipt says where it stopped");
check(/120 minutes/.test(describeReport(first)), "a working receipt states the lapse in minutes");

// ── 6. Keys are namespaced ───────────────────────────────────────────────────
check(runKey("sync:abc", "u1", "c1") === "sync:abc:run:u1:c1", "the key is prefix : run : user : charter");
check(runKey("sync:abc", "u1", "c1") !== runKey("sync:xyz", "u1", "c1"), "a different database fingerprint is a different key");
check(runKey("sync:abc", "u1", "c1") !== runKey("sync:abc", "u2", "c1"), "a different user is a different key");
const runsTs = stripComments(read("lib/domain/mcp/runs.ts"));
check((runsTs.match(/runKey\(syncKeyPrefix\(\)/g) ?? []).length === 3, "all three Redis operations build their key from syncKeyPrefix()");
check(/getRedisPublisher\(\)/.test(runsTs) && (runsTs.match(/if \(!redis\) return/g) ?? []).length === 3, "every operation degrades when Redis is not configured");
check(/"EX",\s*runTtlSeconds\(run\.status\)/.test(runsTs), "a run is never stored without an expiry");
check(/catch \(error\)/.test(runsTs) && (runsTs.match(/catch \(error\)/g) ?? []).length === 3, "a Redis failure is caught in every operation");
check(!/\bthrow\b/.test(runsTs), "no Redis operation rethrows: the closing call must never fail because a bookkeeping key did");

// ── 7. Malformed state is "no run" ───────────────────────────────────────────
check(JSON.stringify(parseRun(JSON.stringify(first))) === JSON.stringify(first), "a stored run round-trips");
for (const [label, raw] of [["null", null], ["empty", ""], ["not JSON", "{oops"], ["an array", "[]"], ["a number", "7"], ["missing fields", JSON.stringify({ charterId: "c" })]] as const) {
  check(parseRun(raw) === null, `parseRun treats ${label} as no run`);
}
check(parseRun(JSON.stringify({ ...first, status: "cancelled" })) === null, "an unknown status is no run");
check(parseRun(JSON.stringify({ ...first, phase: "2" })) === null, "a non-numeric phase is no run");

// ── 8. The tool is a write, on the ledger grant, inside reach ─────────────────
const server = stripComments(read("lib/domain/mcp/server.ts"));
const reg = server.match(/"garden_record_phase",[\s\S]*?\n  \);/)?.[0] ?? "";
check(reg !== "", "garden_record_phase is registered");
check(/annotations:\s*WRITE\b/.test(reg), "it is registered with the write annotations");
check(/requireCapability\(s,\s*"garden:write-rows"/.test(reg), "it sits behind garden:write-rows (a read-only token can't write progress either)");
check(/inputSchema:\s*recordPhaseInput/.test(reg), "it uses the recordPhaseInput schema");
check(/garden_record_phase/.test(server.match(/SERVER_INSTRUCTIONS\s*=[\s\S]*?`;/)?.[0] ?? ""), "the server instructions tell agents about it");
const phaseTs = stripComments(read("lib/domain/mcp/tools/phase.ts"));
check(/scope\.nodeInScope\(charter\.id\)/.test(phaseTs), "the charter must be within the token's reach");
check(/validatePhase\(args\.phase,\s*phaseTotal\)/.test(phaseTs) && /\.phases\.length\s*:\s*0\b/.test(phaseTs), "the phase is checked against the charter's real phase count; a charter with no readable body counts zero and refuses");
check(/recorded:\s*false/.test(phaseTs) && /if \(!\(await saveRun/.test(phaseTs), "a missing Redis answers recorded:false instead of pretending");
check(!/createRows|prisma\.(dataRow|contentNode)\.(create|update|delete)|writeNoteContent/.test(phaseTs), "it writes no rows and no content: progress only");
check(/nextRun\(previous/.test(phaseTs) && /principal\.token\.name/.test(phaseTs), "the run is named for the token, not a person");
const schemas = stripComments(read("lib/domain/mcp/schemas.ts"));
const schemaBlock = schemas.match(/export const recordPhaseInput = z\.object\(\{[\s\S]*?\n\}\);/)?.[0] ?? "";
check(/z\.enum\(\["working", "waiting", "done", "failed"\]\)/.test(schemaBlock), "the schema's status enum is the four statuses");
check(/note:\s*z\.string\(\)\.max\(280\)\.optional\(\)/.test(schemaBlock), "the note is capped in the schema as well");
check(/phase:\s*z\.number\(\)\.int\(\)\.min\(1\)/.test(schemaBlock), "the phase is a positive integer in the schema");

// ── 9. The closing call cleans up; the read reports ───────────────────────────
const sitting = stripComments(read("lib/domain/mcp/tools/sitting.ts"));
check(/await clearRun\(scope\.userId,\s*charter\.id\)/.test(sitting), "garden_record_sitting clears the run it closes");
const readTs = stripComments(read("lib/domain/mcp/tools/read.ts"));
check(/readRun\(scope\.userId,\s*node\.id\)/.test(readTs) && /describeRun\(run,/.test(readTs), "a charter read reports a waiting run through describeRun");
check(/structured\.run\s*=/.test(readTs) && !/note:\s*run\.note/.test(readTs), "the structured run carries progress, not the agent's free-text note");

if (failures > 0) {
  console.error(`\nmcp:runs:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("mcp:runs:check — a run is a short-lived, namespaced record that continues only its own quest, lapses on its own, and cannot write anything but progress");
