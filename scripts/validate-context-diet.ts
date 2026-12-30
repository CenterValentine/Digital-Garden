/**
 * Context-diet gate — the model-facing transcript transforms keep their
 * contracts.
 *
 * Run with: pnpm context:diet:check
 *
 * Why this exists (AI-CONTEXT-ECONOMICS-PLAN, 2026-09-18): a 5-turn charter
 * run re-sent 21.9M tokens because the perception fold switched itself OFF
 * the moment a run ended (`runActive ? lastCheckpoint : null`) — 905 kB of
 * already-digested page data rode along on every later request. The fold's
 * behaviour was never asserted anywhere, so the regression was invisible
 * until a receipt was read by hand. These gates make the contracts a build
 * failure instead.
 *
 * Gates (all reported in one run):
 *   1. Fold on distillation, not run state — perception before the latest
 *      checkpoint OR findings record folds, whether or not a run is active;
 *      a later proposal never lowers the point; the current batch keeps
 *      full vision.
 *   2. Fold on turn — perception and re-readable reads in an earlier turn
 *      fold; `read_content` folds by turn only, never by distillation.
 *   3. Dedupe — a repeated toolCallId is dropped whole; identical
 *      type+input+output gets a pointer stub; the first occurrence, small
 *      outputs, pending calls and reasoning parts are untouched.
 *   4. Transforms are pure and idempotent — the input array is not mutated
 *      and a second application changes nothing (prefix-cache stability).
 *   5. The chat route actually applies both transforms (source anchor).
 *
 * Fixtures are hand-built UIMessage shapes — no Prisma, no env.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import type { UIMessage } from "ai";

import {
  dedupeRepeatedToolParts,
  duplicatePartStates,
  findDistillationPoint,
  perceptionFoldStates,
  supersedeBulkReads,
  supersedePerceptionHistory,
  supersedeWriteInputs,
  teachDeniedApprovals,
  writeInputFoldStates,
  stripReasoningForResend,
  stripOpenAIItemIdsFromModelMessages,
  applyUserContextMarks,
  userMarkStates,
} from "../lib/domain/ai/context-diet";
import { partMarkKey, withContextMarks } from "../lib/domain/ai/context-marks";
import { openaiModelReasons } from "../lib/domain/ai/model-constraints";
import type { ModelMessage } from "ai";
import { coBrowsePageIdentity } from "../lib/domain/ai/co-browse-page-identity";

const errors: string[] = [];
function assert(cond: unknown, msg: string): void {
  if (!cond) errors.push(msg);
}

// ── Fixture helpers ─────────────────────────────────────────────────────────

type Part = Record<string, unknown>;
let nextId = 0;
const big = (tag: string, n = 900): string => `${tag}:` + "x".repeat(n);

function tool(
  type: string,
  opts: {
    id?: string;
    input?: unknown;
    output?: unknown;
    state?: string;
  } = {},
): Part {
  return {
    type: `tool-${type}`,
    toolCallId: opts.id ?? `call-${++nextId}`,
    state: opts.state ?? "output-available",
    input: opts.input ?? {},
    output: opts.output ?? { ok: true },
  };
}
const act = (output: unknown, id?: string, input: unknown = { action: "click" }) =>
  tool("co_browse_act", { id, input, output });
const user = (text = "go"): UIMessage =>
  ({ id: `u-${++nextId}`, role: "user", parts: [{ type: "text", text }] }) as UIMessage;
const assistant = (parts: Part[]): UIMessage =>
  ({ id: `a-${++nextId}`, role: "assistant", parts }) as unknown as UIMessage;
const proposeOk = () => tool("propose_item_iteration", { output: { ok: true } });
const checkpoint = () => tool("record_batch_checkpoint");
const findings = () => tool("record_iteration_findings");

const outputOf = (m: UIMessage, i: number): unknown =>
  (m.parts[i] as { output?: unknown }).output;
const isStub = (v: unknown, word: string): boolean =>
  typeof v === "string" && v.includes(word);

// ── Gate 1: fold on distillation, not run state ─────────────────────────────

{
  // The D1 regression: run finished with findings; earlier perception must
  // STILL fold on the next request.
  const msgs = [
    user(),
    assistant([
      proposeOk(),
      act(big("p1")), // 1
      checkpoint(), // 2
      act(big("p2")), // 3
      findings(), // 4
      act(big("p3")), // 5 — current batch, after the latest distillation
    ]),
  ];
  const states = perceptionFoldStates(msgs);
  assert(
    states.get("1:1") === "folded-distilled",
    "G1: perception before a checkpoint must fold after the run ended (D1 regression)",
  );
  assert(
    states.get("1:3") === "folded-distilled",
    "G1: perception between checkpoint and findings must fold once findings exist",
  );
  assert(
    states.get("1:5") === "kept",
    "G1: perception after the latest distillation point in the live turn must be kept",
  );
  const folded = supersedePerceptionHistory(msgs);
  assert(
    isStub(outputOf(folded[1], 1), "superseded"),
    "G1: model path must stub the folded perception output",
  );
  assert(
    outputOf(folded[1], 5) === outputOf(msgs[1], 5),
    "G1: model path must leave the current batch's perception intact",
  );

  // A new proposal after findings never lowers the distillation point.
  const withNewRun = [
    user(),
    assistant([act(big("a")), findings(), proposeOk(), act(big("b"))]),
  ];
  const s2 = perceptionFoldStates(withNewRun);
  assert(
    s2.get("1:0") === "folded-distilled" && s2.get("1:3") === "kept",
    "G1: a later propose_item_iteration must not un-digest the previous run",
  );

  // No distillation at all, single turn → nothing folds.
  const none = [user(), assistant([act(big("z"))])];
  assert(
    findDistillationPoint(none) === null && perceptionFoldStates(none).get("1:0") === "kept",
    "G1: with no distillation point and one turn, perception stays",
  );
}

// ── Gate 2: fold on turn ────────────────────────────────────────────────────

{
  const msgs = [
    user(),
    assistant([
      act(big("t1")), // 1:0 — earlier turn → folded-turn
      tool("read_content", { output: big("charter") }), // 1:1 → folded-turn
      tool("query_database", { output: big("rows") }), // 1:2 — not ours (bulk-read fold owns it)
    ]),
    user("next"),
    assistant([act(big("t2"))]), // 3:0 — live turn → kept
  ];
  const states = perceptionFoldStates(msgs);
  assert(states.get("1:0") === "folded-turn", "G2: perception in an earlier turn must fold by turn");
  assert(states.get("1:1") === "folded-turn", "G2: read_content in an earlier turn must fold by turn");
  assert(!states.has("1:2"), "G2: query_database is not this fold's business");
  assert(states.get("3:0") === "kept", "G2: perception in the live turn is kept");
  const folded = supersedePerceptionHistory(msgs);
  assert(
    isStub(outputOf(folded[1], 1), "folded") && isStub(outputOf(folded[1], 1), "read_content"),
    "G2: the turn stub names the tool so the model knows what to re-call",
  );

  // The turn stub KEEPS the header — title, type, the column list — so a
  // later step that needs column names does not re-read (round 2: turn 2
  // re-read both ledgers because the stub said "call the tool again").
  const dbRead =
    "Title: Job Opportunities Library\nType: database\nUpdated: 2026-09-18T20:47:04.860Z\n\n# Job Opportunities Library (database, inline) [id: 49746038]\nA curated pipeline of openings.\nSize: tens of rows\n\nColumns:\n- Location (text) — The stated geographic location.\n- Posting URL (url) — The directly observed URL; the dedupe key.\n- Role Title (text) — As posted.\n\n" +
    big("rows", 900);
  const withHeader = [
    user(),
    assistant([tool("read_content", { output: dbRead })]),
    user("next"),
    assistant([]),
  ];
  const stubbed = outputOf(supersedePerceptionHistory(withHeader)[1], 0);
  assert(
    isStub(stubbed, "folded") && isStub(stubbed, "Type: database") && isStub(stubbed, "- Posting URL (url)") && isStub(stubbed, "- Role Title (text)"),
    "G2: a folded database read keeps its Columns block (names AND types) in the stub",
  );
  assert(
    !isStub(stubbed, "A curated pipeline") && !isStub(stubbed, "rows:"),
    "G2: the stub drops the prose and the row body",
  );
  assert(
    typeof stubbed === "string" && stubbed.length < 700,
    `G2: the retained header stays small (got ${typeof stubbed === "string" ? stubbed.length : "?"} chars)`,
  );
  const noteRead = "Title: My note\nType: note\nUpdated: 2026-09-18\n\n" + big("body", 900);
  const noteStub = outputOf(supersedePerceptionHistory([user(), assistant([tool("read_content", { output: noteRead })]), user("n"), assistant([])])[1], 0);
  assert(isStub(noteStub, "Title: My note") && !isStub(noteStub, "body:"), "G2: a folded note read keeps its title lines only");

  // read_content never folds by DISTILLATION — a charter read is not raw perception.
  const readBeforeCheckpoint = [
    user(),
    assistant([tool("read_content", { output: big("charter") }), checkpoint()]),
  ];
  assert(
    perceptionFoldStates(readBeforeCheckpoint).get("1:0") === "kept",
    "G2: read_content before a checkpoint in the live turn must NOT fold (turn rule only)",
  );

  // Small outputs are never worth the cache perturbation.
  const small = [user(), assistant([act("tiny")]), user("next"), assistant([])];
  assert(!perceptionFoldStates(small).has("1:0"), "G2: outputs under the min-chars guard are ignored");
}

// ── Gate 3: dedupe ──────────────────────────────────────────────────────────

{
  // Shape 1 — the same toolCallId persisted again in a later message (D3).
  const shared = act(big("snap"), "call-shared");
  const msgs = [
    user(),
    assistant([shared, { type: "text", text: "status 1" }]),
    assistant([{ ...shared }, { type: "text", text: "status 2" }]),
  ];
  const states = duplicatePartStates(msgs);
  assert(!states.has("1:0"), "G3: the first occurrence of a call is never a duplicate");
  assert(
    states.get("2:0") === "dropped-duplicate-call",
    "G3: a repeated toolCallId in a later message is a dropped duplicate",
  );
  const deduped = dedupeRepeatedToolParts(msgs);
  assert(deduped[1].parts.length === 2, "G3: the first message keeps every part");
  assert(
    deduped[2].parts.length === 1 && (deduped[2].parts[0] as { type: string }).type === "text",
    "G3: the duplicate call is removed WHOLE from the later message, its text kept",
  );

  // Shape 2 — a different call, identical input + output.
  const twice = [
    user(),
    assistant([
      act(big("same"), "c1", { action: "click", name: "Save" }),
      act(big("same"), "c2", { action: "click", name: "Save" }),
      act(big("same"), "c3", { action: "scroll" }), // same output, different input
      act(big("other"), "c4", { action: "click", name: "Save" }),
    ]),
  ];
  const s2 = duplicatePartStates(twice);
  assert(!s2.has("1:0"), "G3: first identical result is kept");
  assert(s2.get("1:1") === "identical-output", "G3: identical type+input+output is a pointer stub");
  assert(!s2.has("1:2"), "G3: same output with a DIFFERENT input is not a duplicate");
  assert(!s2.has("1:3"), "G3: same input with a different output is not a duplicate");
  const d2 = dedupeRepeatedToolParts(twice);
  assert(d2[1].parts.length === 4, "G3: identical-output keeps the part (tool_use/tool_result pairing)");
  assert(
    isStub(outputOf(d2[1], 1), "identical") && isStub(outputOf(d2[1], 1), "co_browse_act"),
    "G3: the identical-output stub names the tool",
  );
  assert(outputOf(d2[1], 0) === outputOf(twice[1], 0), "G3: the first occurrence's output is untouched");
  assert(
    (d2[1].parts[1] as { toolCallId: string }).toolCallId === "c2",
    "G3: the stubbed part keeps its own toolCallId",
  );

  // Never: small outputs, pending calls, reasoning.
  const untouched = [
    user(),
    assistant([
      act("tiny", "s1"),
      act("tiny", "s2"),
      { type: "reasoning", text: big("think") },
      { type: "reasoning", text: big("think") },
      tool("co_browse_act", { id: "pending", state: "input-available", output: undefined }),
      tool("co_browse_act", { id: "pending", state: "input-available", output: undefined }),
    ]),
  ];
  const s3 = duplicatePartStates(untouched);
  assert(s3.size === 0, `G3: small outputs, reasoning and pending calls are never candidates (got ${[...s3.keys()].join(",")})`);
  assert(dedupeRepeatedToolParts(untouched) === untouched, "G3: no candidates → same array back");
}

// ── Gate 4: pure and idempotent ─────────────────────────────────────────────

{
  const shared = act(big("snap"), "call-shared");
  const msgs = [
    user(),
    assistant([proposeOk(), act(big("p1")), checkpoint(), shared, findings()]),
    assistant([{ ...shared }, { type: "text", text: "status" }]),
    user("next"),
    assistant([act(big("live"))]),
  ];
  const before = JSON.stringify(msgs);
  const once = dedupeRepeatedToolParts(supersedePerceptionHistory(msgs));
  assert(JSON.stringify(msgs) === before, "G4: transforms must not mutate their input (persistence path)");
  const twice = dedupeRepeatedToolParts(supersedePerceptionHistory(once));
  assert(
    JSON.stringify(twice) === JSON.stringify(once),
    "G4: applying the transforms twice must equal applying them once (cache stability)",
  );
}

// ── Gate 2b: a folded bulk read keeps its column header ─────────────────────

{
  const queryOut =
    'query_database "Quest Ledger" · 32 of 32 rows · 4 columns · ~2.2k tokens · lifetime: turn\n' +
    "id\tItem\tStatus\tFit\n" +
    Array.from({ length: 30 }, (_, i) => `r${i}\tJob ${i}\tdone\t${50 + i}`).join("\n");
  const msgs = [
    user(),
    assistant([tool("query_database", { output: queryOut })]),
    user("next"),
    assistant([]),
  ];
  const folded = outputOf(supersedeBulkReads(msgs)[1], 0);
  assert(
    isStub(folded, "superseded") && isStub(folded, "columns: id · Item · Status · Fit"),
    "G2b: a folded query_database result keeps its column header line",
  );
  assert(!isStub(folded, "Job 7"), "G2b: the rows themselves are gone");
}

// ── Gate 6: write inputs are superseded by their writes (PR B1) ─────────────

{
  const rows = Array.from({ length: 6 }, (_, i) => ({
    Company: `Co ${i}`,
    "Role Summary": big(`summary-${i}`, 200),
  }));
  const insert = (id: string, output: unknown = { ok: true, rowIds: ["r1"] }) =>
    tool("insert_rows", { id, input: { databaseId: "db-1", rows }, output });
  const msgs = [
    user(),
    assistant([
      insert("w1"), // 1:0 — earlier turn → folded
      insert("w2", { ok: false }), // 1:1 — failed (ok:false alone) → kept
      tool("record_item_result", { id: "w3", input: { itemId: "i1", status: "qualified", verdict: big("v", 700) } }), // 1:2 → folded
      insert("w2e", { error: "schema mismatch" }), // 1:3 — failed (error alone) → kept
    ]),
    user("next"),
    assistant([
      insert("w4"), // 3:0 — live turn, but a checkpoint follows → folded
      checkpoint(), // 3:1
      insert("w5"), // 3:2 — after the distillation point → kept
    ]),
  ];
  const states = writeInputFoldStates(msgs);
  assert(states.get("1:0") === "folded", "G6: a successful write input in an earlier turn folds");
  assert(!states.has("1:1"), "G6: a write reporting ok:false keeps its input (the model may retry)");
  assert(!states.has("1:3"), "G6: a write reporting an error string keeps its input");
  assert(states.get("1:2") === "folded", "G6: record_item_result input folds by turn");
  // Turn rule in isolation: no distillation point anywhere in the transcript.
  const turnOnly = [user(), assistant([insert("w7")]), user("next"), assistant([])];
  assert(
    writeInputFoldStates(turnOnly).get("1:0") === "folded",
    "G6: a successful write in an earlier turn folds even with no checkpoint or findings anywhere",
  );
  assert(states.get("3:0") === "folded", "G6: a write before a checkpoint in the live turn folds (the checkpoint digested it)");
  assert(states.get("3:2") === "kept", "G6: a write after the latest distillation point is kept");
  const liveOnly = [user(), assistant([insert("w6")])];
  assert(
    writeInputFoldStates(liveOnly).get("1:0") === "kept",
    "G6: a write in the live turn with no distillation point is kept",
  );

  const folded = supersedeWriteInputs(msgs);
  const stubbed = folded[1].parts[0] as { input: Record<string, unknown>; output: unknown };
  assert(
    typeof stubbed.input.superseded === "string" && stubbed.input.superseded.includes("insert_rows"),
    "G6: the stub names the tool",
  );
  assert(stubbed.input.databaseId === "db-1", "G6: the stub keeps short scalar addresses (databaseId)");
  assert(!("rows" in stubbed.input), "G6: the stub drops the payload (rows)");
  assert(
    (stubbed.input.superseded as string).includes("6 item(s)"),
    "G6: the stub reports how many items were written",
  );
  assert(
    JSON.stringify(stubbed.output) === JSON.stringify((msgs[1].parts[0] as { output: unknown }).output),
    "G6: the OUTPUT (row ids / receipt) is untouched",
  );
  assert(
    JSON.stringify((folded[1].parts[1] as { input: unknown }).input) ===
      JSON.stringify((msgs[1].parts[1] as { input: unknown }).input),
    "G6: the failed write's input is byte-identical",
  );

  // Small inputs are never worth it.
  const small = [user(), assistant([tool("update_row", { input: { rowId: "r", cells: { Fit: 1 } } })]), user("n"), assistant([])];
  assert(!writeInputFoldStates(small).has("1:0"), "G6: inputs under the min-chars guard are ignored");

  // A fold must shrink: an input of many short scalars (over the min-chars
  // guard, but every field is an "address" the stub would keep) stays.
  const scalarHeavy: Record<string, string> = {};
  for (let i = 0; i < 14; i++) scalarHeavy[`field${i}`] = `${i}-` + "s".repeat(60);
  const wide = [
    user(),
    assistant([tool("update_row", { input: scalarHeavy, output: { ok: true } })]),
    user("n"),
    assistant([]),
  ];
  assert(
    JSON.stringify(scalarHeavy).length >= 600 && !writeInputFoldStates(wide).has("1:0"),
    "G6: an input whose stub would be longer than the input is left alone",
  );
  // …and the invariant holds for every part the transform does fold.
  for (const [mi, m] of folded.entries()) {
    for (const [pi, part] of m.parts.entries()) {
      if (states.get(`${mi}:${pi}`) !== "folded") continue;
      const before = JSON.stringify((msgs[mi].parts[pi] as { input: unknown }).input).length;
      const after = JSON.stringify((part as { input: unknown }).input).length;
      assert(after < before, `G6: folded write ${mi}:${pi} must shrink (${before} → ${after})`);
    }
  }

  // propose_item_iteration folds only once findings exist after it.
  const items = Array.from({ length: 12 }, (_, i) => ({ title: `Item ${i}`, url: `https://x/${i}`, note: big("n", 60) }));
  const proposal = () => tool("propose_item_iteration", { input: { items, source: "page" }, output: { ok: true } });
  const duringRun = [user(), assistant([proposal(), checkpoint()]), user("n"), assistant([])];
  assert(
    writeInputFoldStates(duringRun).get("1:0") === "kept",
    "G6: the proposal's item list is kept while the run has no findings — even across a turn",
  );
  const afterRun = [user(), assistant([proposal(), checkpoint(), findings()])];
  assert(
    writeInputFoldStates(afterRun).get("1:0") === "folded",
    "G6: the proposal's item list folds once record_iteration_findings exists",
  );
}

// ── Gate 7: co-browse page identity ignores state (PR B2) ───────────────────

{
  const a = coBrowsePageIdentity("https://www.linkedin.com/jobs/search-results/?currentJobId=1&keywords=x");
  const b = coBrowsePageIdentity("https://www.linkedin.com/jobs/search-results/?currentJobId=2&keywords=x#top");
  assert(a === b, "G7: a query-string / hash change is the same document");
  assert(a === "https://www.linkedin.com/jobs/search-results/", "G7: identity is origin + pathname");
  assert(
    coBrowsePageIdentity("https://www.linkedin.com/jobs/view/123/") !== a,
    "G7: a path change is a new document",
  );
  assert(
    coBrowsePageIdentity("https://a.example/p") !== coBrowsePageIdentity("https://b.example/p"),
    "G7: a different origin is a new document",
  );
  assert(coBrowsePageIdentity("about:blank?x=1") === "about:blank", "G7: non-URL input still drops state textually");
}

// ── Gate 8: a denied approval teaches (plan §6b.4) ──────────────────────────

{
  const denied = {
    type: "tool-query_database",
    toolCallId: "d1",
    state: "output-denied",
    input: { budget: 20000 },
    approval: { id: "a1", approved: false },
  };
  const withReason = { ...denied, toolCallId: "d2", approval: { id: "a2", approved: false, reason: "not now" } };
  const other = { type: "tool-create_docx", toolCallId: "d3", state: "output-denied", input: {}, approval: { id: "a3", approved: false } };
  const msgs = [user(), assistant([denied, withReason, other, act(big("ok"))])];
  const taught = teachDeniedApprovals(msgs);
  const reasonOf = (i: number) => ((taught[1].parts[i] as { approval?: { reason?: string } }).approval?.reason ?? "");
  assert(/smaller read|lower budget/.test(reasonOf(0)) && /Do NOT re-request/.test(reasonOf(0)), "a denied query_database gets the smaller-read teaching reason");
  assert(reasonOf(1) === "not now", "a client-supplied reason is kept verbatim");
  assert(/declined this create_docx call/.test(reasonOf(2)) && /Do NOT repeat/.test(reasonOf(2)), "any other denied tool gets the generic teaching reason naming the tool");
  assert((taught[1].parts[0] as { state: string }).state === "output-denied", "the part's state is untouched — only what the model reads changes");
  assert(taught[1].parts[3] === msgs[1].parts[3], "non-denied parts are the same objects");
  assert(JSON.stringify(msgs[1].parts[0]) === JSON.stringify(denied), "the input is not mutated (persistence path)");
}

// ── Gate 5: the route applies both ──────────────────────────────────────────

{
  const routeSrc = readFileSync(
    path.join(process.cwd(), "app/api/ai/chat/route.ts"),
    "utf8",
  );
  const anchor = routeSrc.indexOf("const resolvedMessages = resolveAttachmentsForModel(");
  assert(anchor >= 0, "G5: route anchor `resolvedMessages = resolveAttachmentsForModel(` not found — the model-message assembly moved; update this gate");
  const block = routeSrc.slice(anchor, anchor + 1200);
  assert(block.includes("supersedePerceptionHistory("), "G5: the chat route must apply supersedePerceptionHistory in the model-message assembly");
  assert(block.includes("dedupeRepeatedToolParts("), "G5: the chat route must apply dedupeRepeatedToolParts in the model-message assembly");
  assert(block.includes("supersedeWriteInputs("), "G5: the chat route must apply supersedeWriteInputs in the model-message assembly");
  assert(block.includes("teachDeniedApprovals("), "G5: the chat route must apply teachDeniedApprovals in the model-message assembly");
  // User marks go first: they stub (never remove), so the index-keyed fold
  // maps computed after them still describe the shape the UI sees.
  assert(
    /supersedePerceptionHistory\(\s*(\/\/[^\n]*\n\s*)*applyUserContextMarks\(/.test(block),
    "G5: the chat route must apply applyUserContextMarks FIRST — directly inside supersedePerceptionHistory( — so every later fold map keys the same shape",
  );
  // The tail is reserved for item runs AND charter turns (ITERATION-RUN-
  // HARNESS-FIXES §9): one `tailDeliverables` feeds the size, the tool list
  // and the notice; a continuation opens with a floor, not the remainder.
  assert(
    /reservedTailTools\(\s*tailDeliverables/.test(routeSrc) &&
      routeSrc.includes("reservedTailSize(tailDeliverables)") &&
      routeSrc.includes("if (!tailDeliverables) {") &&
      routeSrc.includes("tailGate.active = inTail") &&
      routeSrc.includes("tailGate.notice = stepsRemainingNotice({") &&
      routeSrc.includes("withBudgetNotice(output, tailGate.notice)") &&
      !/tailGate\.noticeStep = stepNumber;\s*return \{\s*activeTools: stepActiveTools,\s*messages: \[/.test(routeSrc) &&
      routeSrc.includes("return tailRefusalNotice({") &&
      !routeSrc.includes("stepActiveTools.filter((t) => tailToolsForTurn.includes(t))") &&
      routeSrc.includes("stepsRemainingNotice({") &&
      routeSrc.includes("tailTools: tailToolsForTurn") &&
      routeSrc.includes("CHARTER_TURN_DELIVERABLES") &&
      routeSrc.includes("continuationStepCap({"),
    "G5: prepareStep must reserve the deliverable tail (item runs AND charter turns) from tailDeliverables — enforced at execute through tailGate, never by narrowing the tool list (§10 L2) — append the remaining-steps notice naming the tail tools, and size continuations with continuationStepCap (plan §6b, §9)",
  );
  const engineSrc = readFileSync(path.join(process.cwd(), "lib/domain/ai/use-conversation-engine.ts"), "utf8");
  assert(
    engineSrc.includes("coBrowsePageIdentity(base.url) !== coBrowsePageIdentity(url)"),
    "G5: coBrowseSnapshotOrDelta must keyframe on page IDENTITY (origin+path), not the full URL",
  );
  assert(
    block.indexOf("dedupeRepeatedToolParts(") < block.indexOf("supersedePerceptionHistory("),
    "G5: dedupe must wrap (run after) the index-keyed folds — it is the only pass that removes parts",
  );
}

// ── Gate 8: OpenAI reasoning rides the cache (plan §10 L1) ─────────────────
//
// Prod e5b899a2 (2026-09-30, gpt-6-sol, wire probe on): the body only grew
// step to step, yet the cached-token count froze at the first tool call of
// every request. The reasoning items were the missing piece — stripped from
// the transcript, and never requested as encrypted content for a family the
// adapter does not know. Three rules, each mutation-tested.

{
  const enc = (text = "", blob: string | null = "ENC") => ({
    type: "reasoning",
    text,
    ...(blob ? { providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: blob } } } : {}),
  });
  const msgs = [user(), assistant([enc(), { type: "text", text: "a" }]), assistant([enc("", null), { type: "text", text: "b" }])];
  const kept = stripReasoningForResend(msgs, "openai");
  assert(
    kept[1].parts.length === 2 && kept[2].parts.length === 1,
    "G8: for OpenAI a reasoning part WITH encrypted content is resent; one without is still dropped",
  );
  assert(
    stripReasoningForResend(msgs, "deepseek")[1].parts.length === 1,
    "G8: other vendors still drop every reasoning part (dead weight)",
  );
  assert(
    stripReasoningForResend(msgs, "anthropic")[2].parts.length === 2,
    "G8: Anthropic keeps its reasoning parts (signed thinking)",
  );

  const model: ModelMessage[] = [
    { role: "user", content: "go" },
    {
      role: "assistant",
      content: [
        { type: "reasoning", text: "", providerOptions: { openai: { itemId: "rs_1", reasoningEncryptedContent: "ENC" } } },
        { type: "text", text: "t", providerOptions: { openai: { itemId: "msg_1" } } },
        { type: "tool-call", toolCallId: "c1", toolName: "x", input: {}, providerOptions: { openai: { itemId: "fc_1", phase: "final" } } },
      ],
    },
  ];
  const stripped = stripOpenAIItemIdsFromModelMessages(model);
  const content = stripped[1].content as Array<{ type: string; providerOptions?: Record<string, Record<string, unknown>> }>;
  assert(
    content[0].providerOptions?.openai?.itemId === "rs_1" &&
      content[1].providerOptions?.openai?.itemId === undefined &&
      content[2].providerOptions?.openai?.itemId === undefined &&
      content[2].providerOptions?.openai?.phase === "final",
    "G8: the step's model messages lose openai.itemId on text and tool-call parts (sibling keys kept) and keep it on reasoning",
  );
  assert(stripOpenAIItemIdsFromModelMessages(stripped)[1] === stripped[1], "G8: the id strip is idempotent");
  assert(
    openaiModelReasons("gpt-6-sol") && openaiModelReasons("gpt-5.6-terra") && openaiModelReasons("o3") &&
      !openaiModelReasons("gpt-5-chat-latest") && !openaiModelReasons("gpt-4.1"),
    "G8: openaiModelReasons knows gpt-6 / gpt-5 / o-series and not the chat models",
  );
  const routeSrc8 = readFileSync(path.join(process.cwd(), "app/api/ai/chat/route.ts"), "utf8");
  assert(
    routeSrc8.includes("openaiModelReasons(activeModelId) ? { forceReasoning: true }") &&
      routeSrc8.includes("stripOpenAIItemIdsFromModelMessages(rawStepMessages)") &&
      /hasCheckpointTool: isOffered\("phase_checkpoint"\)/.test(routeSrc8) &&
      !/buildSystemPrompt\(\{[\s\S]{0,1200}isAdvertised\(/.test(routeSrc8) &&
      routeSrc8.includes("for (const id of CHARTER_TURN_TOOLS) if (id in tools) activated.add(id)") &&
      routeSrc8.includes("CHARTER_TURN_TOOLS.includes(id)") &&
      routeSrc8.includes("withAnthropicCacheBreakpoint(rawStepMessages)") &&
      routeSrc8.includes("withAnthropicCacheBreakpoint(modelMessages)") &&
      routeSrc8.includes("trimToLastStepStart(body.messages ?? [])") &&
      routeSrc8.includes("system: systemPromptForDiag,"),
    "G8 wiring: the route forces reasoning for OpenAI reasoning families, strips item ids from each step's messages, reads system-prompt flags from isOffered (never a summon), gives charter turns their whole tool set from the first request (isOffered agrees), marks an Anthropic breakpoint on every step and on the volley, cuts a volley's transcript at the approval step, and shares ONE system prompt between the stream and the volley",
  );
}

// ── Gate 9: screenshots fold by turn whatever their length ──────────────────
// AI-VIEW-SCREEN-PLAN D9. A view_screen result is a short URL standing for
// ~1.5k image tokens (and a presigned URL that dies in 7 days) — the 600-char
// threshold must not keep an earlier turn's screenshot in the prompt.

{
  const shot = (tag: string) =>
    tool("view_screen", { output: { ok: true, via: "active-tab", imageUrl: `https://r2.example/${tag}.jpg` } });
  const msgs = [
    user(),
    assistant([shot("old")]), // 1:0 — earlier turn
    user(),
    assistant([shot("a"), shot("b")]), // 3:0, 3:1 — the current turn
  ];
  assert(
    JSON.stringify(outputOf(msgs[1], 0)).length < 600,
    "G9 fixture: the screenshot result must be under the 600-char threshold, or this gate proves nothing",
  );
  const states = perceptionFoldStates(msgs);
  assert(states.get("1:0") === "folded-turn", "G9: an earlier turn's screenshot must fold even under 600 chars");
  assert(
    states.get("3:0") === "kept" && states.get("3:1") === "kept",
    "G9: every screenshot in the current turn must be kept (no intra-turn rewrite — the prefix cache)",
  );
  const folded = supersedePerceptionHistory(msgs);
  assert(
    typeof outputOf(folded[1], 0) === "string" && !String(outputOf(folded[1], 0)).includes("r2.example"),
    "G9: the folded screenshot must carry no image URL to the model",
  );
  // view_image (D14): the same — an earlier turn's image file folds by turn.
  const viewed = [user(), assistant([tool("view_image", { output: { ok: true, via: "file", imageUrl: "https://r2.example/f.png" } })]), user()];
  assert(perceptionFoldStates(viewed).get("1:0") === "folded-turn", "G9: an earlier turn's view_image result must fold even under 600 chars");
  // A theme preview carries up to nine pictures: same rule.
  const preview = [user(), assistant([tool("preview_site_theme", { output: { ok: true, text: "t", images: [{ url: "https://r2.example/p.jpg" }] } })]), user()];
  assert(perceptionFoldStates(preview).get("1:0") === "folded-turn", "G9: an earlier turn's theme preview must fold even under 600 chars");
  // The size exemption is for image-bearing tools only: a short read_page stays.
  const shortRead = [user(), assistant([tool("read_page", { output: "short" })]), user()];
  assert(
    perceptionFoldStates(shortRead).get("1:0") === undefined,
    "G9: the size exemption must not extend to text tools (a short read is not worth a cache perturbation)",
  );
}

// ── Gate 10: user context marks (CONTEXT-WINDOW-EDITOR-PLAN §5) ────────────

{
  const textPart = (text: string): Part => ({ type: "text", text });
  const reasoningPart = (text: string): Part => ({ type: "reasoning", text });
  const filePart = (): Part => ({ type: "file", mediaType: "text/plain", filename: "a.txt", url: "data:text/plain;base64,aGk=" });
  const partKeyOf = (m: UIMessage, i: number) => partMarkKey(m.parts[i], i);

  // (a) a removed tool result is stubbed, its input kept, the part present.
  {
    const a1 = assistant([tool("search_web", { input: { query: "vesta" }, output: big("results") })]);
    const msgs = [user(), withContextMarks(a1, { removed: [partKeyOf(a1, 0)] }), user("next")];
    const states = userMarkStates(msgs);
    assert(states.get("1:0") === "removed", "G10a: a part keyed in `removed` must be `removed`");
    const out = applyUserContextMarks(msgs, "deepseek");
    assert(out[1].parts.length === 1, "G10a: the tool part must stay present (call/result pairing)");
    assert(isStub(outputOf(out[1], 0), "removed from context"), "G10a: the tool output must be the user-removed stub");
    assert(
      JSON.stringify((out[1].parts[0] as { input?: unknown }).input) === JSON.stringify({ query: "vesta" }),
      "G10a: the tool input must be kept verbatim",
    );
    assert(msgs[1].parts[0] !== out[1].parts[0] && outputOf(msgs[1], 0) !== outputOf(out[1], 0), "G10a: the input array must not be mutated");
  }

  // (b) the live tail is untouched even when marked.
  {
    const live = assistant([tool("read_page", { output: big("live") })]);
    const u = withContextMarks(user("ask"), { lineAbove: true });
    const msgs = [user(), assistant([tool("read_page", { output: big("old") })]), u, withContextMarks(live, { removed: [partKeyOf(live, 0)] })];
    const states = userMarkStates(msgs);
    assert(states.get("3:0") === undefined, "G10b: a mark on the live assistant message must be ignored");
    assert(states.get("1:0") === "behind-line", "G10b: a line on the live user message puts everything before it behind the line");
    const out = applyUserContextMarks(msgs, "deepseek");
    assert(outputOf(out[3], 0) === outputOf(msgs[3], 0), "G10b: the live tail must be byte-identical");
    assert(isStub(outputOf(out[1], 0), "behind the user's context line"), "G10b: behind-line tool outputs must be stubbed");
  }

  // (c) the line stubs every markable part of every earlier message; text
  //     becomes one stub per message, never an empty message.
  {
    const a = assistant([textPart("first"), textPart("second"), tool("search_web", { output: big("r") })]);
    const msgs = [user("q1"), a, withContextMarks(user("q2"), { lineAbove: true }), assistant([textPart("reply")]), user("q3")];
    const out = applyUserContextMarks(msgs, "deepseek");
    const texts = out[1].parts.filter((p) => (p as { type?: string }).type === "text").map((p) => (p as { text?: string }).text);
    assert(texts.length === 2 && texts[0] === "[behind the user's context line]" && texts[1] === "", "G10c: text parts behind the line collapse to one stub + empties");
    assert((out[0].parts[0] as { text?: string }).text === "[behind the user's context line]", "G10c: the earlier user message is stubbed, not emptied");
    assert((out[3].parts[0] as { text?: string }).text === "reply", "G10c: the message after the line is untouched");
    assert(userMarkStates(msgs).get("2:0") === undefined, "G10c: the line message itself is not behind the line");
  }

  // (d) Anthropic signed thinking on a tool turn survives a mark; on
  //     DeepSeek the same mark drops the reasoning part.
  {
    const a = assistant([reasoningPart(big("think")), tool("search_web", { output: "ok" })]);
    const marked = withContextMarks(a, { removed: [partKeyOf(a, 0)] });
    const msgs = [user(), marked, user("next")];
    const claude = applyUserContextMarks(msgs, "anthropic");
    assert(claude[1].parts.length === 2 && (claude[1].parts[0] as { type?: string }).type === "reasoning", "G10d: locked Anthropic reasoning must survive a mark");
    const deepseek = applyUserContextMarks(msgs, "deepseek");
    assert(deepseek[1].parts.length === 1 && (deepseek[1].parts[0] as { type?: string }).type?.startsWith("tool-"), "G10d: marked reasoning on a non-Anthropic vendor is dropped");
  }

  // (e) a marked file part on a user message is dropped whole; `data-*`
  //     parts are never markable.
  {
    const u = { id: "u-file", role: "user", parts: [{ type: "data-charter", data: { id: "c" } }, filePart(), textPart("read this")] } as unknown as UIMessage;
    const msgs = [withContextMarks(u, { removed: [partKeyOf(u, 1), partKeyOf(u, 0)] }), assistant([textPart("ok")]), user("next")];
    const states = userMarkStates(msgs);
    assert(states.get("0:0") === undefined, "G10e: a data-* part must never carry a mark state");
    assert(states.get("0:1") === "removed", "G10e: the file part must be removed");
    const out = applyUserContextMarks(msgs, "deepseek");
    assert(out[0].parts.length === 2 && !out[0].parts.some((p) => (p as { type?: string }).type === "file"), "G10e: the file part must be dropped from the model-facing copy");
    assert((out[0].parts[0] as { type?: string }).type === "data-charter", "G10e: the data part must stay");
  }

  // (f) precedence with a rule fold on the same part: the mark goes first,
  //     the perception fold still sees a stubbed (short) output and leaves
  //     it alone — no double stub, same part count.
  {
    const a = assistant([tool("read_page", { output: big("page") })]);
    const msgs = [user(), withContextMarks(a, { removed: [partKeyOf(a, 0)] }), user("next")];
    const chained = supersedePerceptionHistory(applyUserContextMarks(msgs, "deepseek"));
    assert(isStub(outputOf(chained[1], 0), "removed from context"), "G10f: the user mark wins over the turn fold on the same part");
    assert(chained[1].parts.length === 1, "G10f: no part is added or removed by the chain");
    const twice = applyUserContextMarks(applyUserContextMarks(msgs, "deepseek"), "deepseek");
    assert(JSON.stringify(twice) === JSON.stringify(applyUserContextMarks(msgs, "deepseek")), "G10f: applyUserContextMarks must be idempotent");
  }

  // (g) tool parts key by toolCallId, so a mark survives re-indexing.
  {
    const a = assistant([textPart("x"), tool("search_web", { id: "call-stable", output: big("r") })]);
    const key = partKeyOf(a, 1);
    assert(key === "call:call-stable", "G10g: tool parts key by `call:<toolCallId>`");
    const reindexed = assistant([tool("search_web", { id: "call-stable", output: big("r") })]);
    const msgs = [user(), withContextMarks(reindexed, { removed: [key] }), user("next")];
    assert(userMarkStates(msgs).get("1:0") === "removed", "G10g: the mark must follow the toolCallId, not the index");
  }
}

// ── Report ──────────────────────────────────────────────────────────────────

if (errors.length > 0) {
  console.error(`\n✖ context:diet:check failed — ${errors.length} problem(s):\n`);
  for (const e of errors) console.error(`  ${e}\n`);
  process.exit(1);
}
console.log("✓ context:diet:check — fold-on-distillation, fold-on-turn, dedupe, write inputs, page identity, purity, route wiring, OpenAI reasoning rides the cache");
