/**
 * Approvals gate (MCP-APPS-PLAN §3): when an AI client cannot ask the user
 * itself (ChatGPT can't show an elicitation), the garden asks on its own page.
 * That page is the one place an AI's request becomes a person's decision, so
 * every way it could be forged, replayed or leaked is pinned here.
 *
 *   1. UNGUESSABLE AND NEVER A KEY INJECTION. 144-bit ids; anything not exactly
 *      that shape is refused before it can become part of a Redis key.
 *   2. BOUND. A record is for one user, one token, one kind and one SUBJECT (a
 *      hash of exactly the ids it covers, order-independent). Approving rows A
 *      and B can never delete row C, and no other token or account can spend it.
 *   3. SINGLE USE. Spending is a `DEL` whose count decides the winner, not a
 *      read-then-write.
 *   4. EXPIRING. Fifteen minutes from the request; time beats state.
 *   5. ONLY THE ACCOUNT HOLDER DECIDES, AND ONLY BY CLICKING. The actor is
 *      checked before anything is revealed; the only entry is a POST that
 *      refuses cross-site and non-JSON requests; the page decides nothing on
 *      load (a chat app unfurling the link must never approve); no MCP tool
 *      can decide.
 *   6. NOTHING LEAKS. A missing record, another account's record and a
 *      malformed id get the same words; the page never uses innerHTML.
 *   7. THE WORDS ARE THE GARDEN'S. Stored text is stripped of control
 *      characters and capped; the AI's reason is shown quoted and attributed.
 *   8. THE DELETE FLOW KEEPS WHAT WORKED. Form elicitation stays first; the
 *      approval link is only for clients that cannot ask; the approval covers
 *      only the user's own rows; without Redis the old "held" message stays;
 *      a declined approval deletes nothing.
 *
 * Mutation-tested at introduction; see the completion log.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { foreignPostRefusal } from "@/lib/infrastructure/auth/own-page";
import {
  APPROVAL_KINDS,
  APPROVAL_TTL_SECONDS,
  DECISION_REFUSAL_COPY,
  MAX_CLIENT_CHARS,
  MAX_LINES,
  MAX_LINE_CHARS,
  MAX_REASON_CHARS,
  MAX_SUMMARY_CHARS,
  UNAVAILABLE_COPY,
  approvalIndexKey,
  approvalKey,
  approvalLink,
  approvalStatus,
  buildApproval,
  checkConsume,
  decideApproval,
  describePending,
  isApprovalId,
  newApprovalId,
  parseApproval,
  remainingSeconds,
  subjectHash,
  type ApprovalKind,
  type ApprovalRecord,
  type ApprovalWanted,
} from "@/lib/domain/mcp/approvals-pure";

const ROOT = process.env.MCP_APPROVALS_ROOT || process.cwd();

let failures = 0;
function check(pass: boolean, label: string): void {
  if (!pass) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel);
  }
  return out;
}

const T0 = new Date("2026-12-14T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);
const DB = "0b9a1c52-6f0e-4d52-9a67-2f6a0c6a9e11";
const ROWS = ["row-a", "row-b"];
const base = (over: Partial<Parameters<typeof buildApproval>[0]> = {}) =>
  buildApproval({ id: newApprovalId(), userId: "u1", tokenId: "t1", kind: "delete-rows", subject: [DB, ...ROWS], summary: 'Delete 2 rows from "Jobs"', lines: ["Acme [a1b2]"], reason: "They are duplicates", client: "ChatGPT", openId: DB, ...over }, T0);
const wantedFor = (r: ApprovalRecord): ApprovalWanted => ({ userId: r.userId, tokenId: r.tokenId, kind: r.kind, subjectHash: r.subjectHash });

// ── 1. Ids ───────────────────────────────────────────────────────────────────
const ids = new Set(Array.from({ length: 300 }, () => newApprovalId()));
check(ids.size === 300, "300 generated ids are all different");
check([...ids].every((id) => id.length === 24 && isApprovalId(id)), "an id is 24 URL-safe characters (144 bits)");
for (const bad of ["", "short", "x".repeat(23), "x".repeat(25), `${"a".repeat(23)}/`, `${"a".repeat(23)}:`, `${"a".repeat(23)}*`, `${"a".repeat(23)} `, "../../etc/passwd-aaaaaaa", `${"a".repeat(23)}\n`, 12345, null, undefined, {}]) {
  check(!isApprovalId(bad), `isApprovalId refuses ${JSON.stringify(bad)}`);
}
check(JSON.stringify(APPROVAL_KINDS) === JSON.stringify(["delete-rows", "trash-items", "scribe-action"]), "exactly three things can be approved: deleting the user's own rows, moving their items to the trash, and one exact tool call Scribe asked about");

// ── 2. Binding ───────────────────────────────────────────────────────────────
check(subjectHash("delete-rows", ["a", "b", "c"]) === subjectHash("delete-rows", ["c", "a", "b"]), "the subject is the SET of ids, not their order");
check(subjectHash("delete-rows", ["a", "b"]) !== subjectHash("delete-rows", ["a", "b", "c"]), "one more row is a different subject");
check(subjectHash("delete-rows", ["a", "b"]) !== subjectHash("delete-rows", ["a"]), "one fewer row is a different subject");
const OTHER_KIND: ApprovalKind = "trash-items";
check(subjectHash("delete-rows", ["a", "b"]) !== subjectHash(OTHER_KIND, ["a", "b"]), "the same ids under another kind of action are a different subject");
check(subjectHash("delete-rows", ["db1", "a"]) !== subjectHash("delete-rows", ["db2", "a"]), "the same row under another database is a different subject");
check(/^[0-9a-f]{32}$/.test(subjectHash("delete-rows", ["a"])), "the subject hash is 32 hex characters");
const rec = base();
check(rec.subjectHash === subjectHash("delete-rows", [DB, ...ROWS]) && rec.userId === "u1" && rec.tokenId === "t1" && rec.kind === "delete-rows", "a record carries its user, token, kind and subject");
const w = wantedFor(rec);
const approved: ApprovalRecord = { ...rec, state: "approved", decidedAt: at(5).toISOString() };
check(checkConsume(approved, w, at(10)) === "ok", "an approved, unexpired record matching every binding is spendable");
check(checkConsume(approved, { ...w, userId: "u2" }, at(10)) === "mismatch", "another account can't spend it");
check(checkConsume(approved, { ...w, tokenId: "t2" }, at(10)) === "mismatch", "another token can't spend it");
check(checkConsume(approved, { ...w, kind: OTHER_KIND }, at(10)) === "mismatch", "an approval for one kind of action can't be spent on another");
const scribeYes: ApprovalRecord = { ...base({ kind: "scribe-action" }), state: "approved", decidedAt: at(5).toISOString() };
for (const kind of ["delete-rows", "trash-items"] as const) {
  check(checkConsume(scribeYes, { ...wantedFor(scribeYes), kind, subjectHash: subjectHash(kind, [DB, ...ROWS]) }, at(10)) === "mismatch", `an approval given to Scribe can't be spent as ${kind} by an outside app`);
}
check(checkConsume(approved, { ...w, subjectHash: subjectHash("delete-rows", [DB, "row-c"]) }, at(10)) === "mismatch", "a different set of rows can't spend it");
check(checkConsume(approved, { ...w, subjectHash: subjectHash("delete-rows", [DB, ...ROWS, "row-c"]) }, at(10)) === "mismatch", "a superset of the approved rows can't spend it");
check(checkConsume({ ...approved, expiresAt: at(-1).toISOString() }, { ...w, userId: "u2" }, at(10)) === "mismatch", "bindings are checked before expiry: a stranger learns nothing about its state");
check(checkConsume({ ...rec }, w, at(10)) === "pending", "a pending record is not spendable, and says so");
check(checkConsume({ ...rec, state: "declined" }, w, at(10)) === "declined", "a declined record says so");

// ── 4. Expiry ────────────────────────────────────────────────────────────────
check(APPROVAL_TTL_SECONDS === 900 && rec.expiresAt === at(900).toISOString(), "a request lapses 15 minutes after it is made");
check(approvalStatus(rec, at(899)) === "pending" && approvalStatus(rec, at(900)) === "expired" && approvalStatus(rec, at(901)) === "expired", "pending until the expiry instant, expired from it");
check(approvalStatus(approved, at(901)) === "expired", "time beats state: an approved record past its expiry is expired");
check(checkConsume(approved, w, at(901)) === "expired", "an expired approval is not spendable");
check(remainingSeconds(rec, at(0)) === 900 && remainingSeconds(rec, at(899.5)) === 1 && remainingSeconds(rec, at(2000)) === 1, "remaining seconds are whole, and never zero (a store must not be given 0)");

// ── 5. Only the account holder decides ───────────────────────────────────────
const yes = decideApproval(rec, "approve", "u1", at(60));
check(yes.record?.state === "approved" && yes.record.decidedAt === at(60).toISOString() && !yes.refusal, "the owner approves a pending request");
check(decideApproval(rec, "decline", "u1", at(60)).record?.state === "declined", "the owner declines a pending request");
check(rec.state === "pending" && rec.decidedAt === undefined, "deciding does not mutate the stored record");
check(yes.record?.expiresAt === rec.expiresAt, "a decision does not extend the expiry");
check(decideApproval(rec, "approve", "u2", at(60)).refusal === "not-yours", "another account can't approve");
check(decideApproval(rec, "approve", "", at(60)).refusal === "not-yours", "no signed-in actor can't approve");
check(decideApproval(approved, "decline", "u2", at(60)).refusal === "not-yours", "a stranger is told \"not yours\" even about a decided record");
check(decideApproval({ ...rec, expiresAt: at(-1).toISOString() }, "approve", "u2", at(60)).refusal === "not-yours", "a stranger is told \"not yours\" even about an expired record");
check(decideApproval(rec, "approve", "u1", at(901)).refusal === "expired", "the owner can't approve after the expiry");
check(decideApproval(approved, "decline", "u1", at(60)).refusal === "already-decided", "an approval can't be flipped to a decline");
check(decideApproval({ ...rec, state: "declined" }, "approve", "u1", at(60)).refusal === "already-decided", "a decline can't be flipped to an approval");
check(DECISION_REFUSAL_COPY["not-yours"] === UNAVAILABLE_COPY, "\"not yours\" reads exactly like \"not available\" (no existence leak)");
check(!/\b(u1|u2|account id|token)\b/i.test(UNAVAILABLE_COPY) && /different account/.test(UNAVAILABLE_COPY), "the unavailable text names no ids and says what a person can do about it");

// ── 7. The words ─────────────────────────────────────────────────────────────
const messy = buildApproval(
  { id: newApprovalId(), userId: "u", tokenId: "t", kind: "delete-rows", subject: ["x"], summary: "S\n\nummary\u0000 ".repeat(100), lines: Array.from({ length: 30 }, (_, i) => `line\n${i}\u0007 ` + "y".repeat(500)), reason: "r\r\n ".repeat(500), client: "c\n".repeat(200), openId: undefined },
  T0
);
check(messy.summary.length <= MAX_SUMMARY_CHARS && messy.reason.length <= MAX_REASON_CHARS && messy.client.length <= MAX_CLIENT_CHARS, "summary, reason and client are capped");
check(messy.lines.length === MAX_LINES && messy.lines.every((l) => l.length <= MAX_LINE_CHARS), "at most 10 lines, each capped");
check(![messy.summary, messy.reason, messy.client, ...messy.lines].some((t) => /[\u0000-\u001f\u007f]/.test(t)), "control characters (newlines, NUL, bell) never survive into stored text");
check(!/\s{2,}/.test(messy.summary + messy.reason), "runs of whitespace are collapsed");
check(base({ client: "   " }).client === "An AI" && base({ reason: undefined }).reason === "" && base({ lines: undefined }).lines.length === 0, "missing client, reason and lines have safe defaults");
check(base({ openId: undefined }).openId === undefined && base().openId === DB, "the item to open is kept only when there is one");
const pend = describePending(rec, "https://garden.example/approve/abc");
check(pend.includes("https://garden.example/approve/abc") && pend.includes(rec.summary) && /exactly the same rows/.test(pend) && /15 minutes/.test(pend), "the agent's instruction names the link, the request, the retry rule and the lapse");

check(/exactly the same items/.test(describePending(base({ kind: "trash-items" }), "https://garden.example/approve/abc")), "a trash request tells the agent to retry with the same items, not rows");

// ── link, keys, parse ────────────────────────────────────────────────────────
check(approvalLink("https://garden.example/", rec.id) === `https://garden.example/approve/${rec.id}`, "the link is origin + /approve/ + the id, and nothing else");
check(!/[?#=&]/.test(approvalLink("https://garden.example", rec.id)), "the link has no query, no fragment, no secret");
check(approvalKey("sync:a", "id1") !== approvalKey("sync:b", "id1"), "a different database fingerprint is a different approval key");
check(approvalIndexKey("sync:a", w) !== approvalIndexKey("sync:b", w), "a different database fingerprint is a different index key");
for (const [label, other] of [["user", { ...w, userId: "u2" }], ["token", { ...w, tokenId: "t2" }], ["subject", { ...w, subjectHash: "0".repeat(32) }]] as const) {
  check(approvalIndexKey("sync:a", w) !== approvalIndexKey("sync:a", other), `the index key differs by ${label}`);
}
check(JSON.stringify(parseApproval(JSON.stringify(rec))) === JSON.stringify(rec), "a stored record round-trips");
for (const [label, raw] of [["null", null], ["empty", ""], ["not JSON", "{oops"], ["an array", "[]"], ["missing fields", JSON.stringify({ id: rec.id })]] as const) {
  check(parseApproval(raw) === null, `parseApproval treats ${label} as no record`);
}
check(parseApproval(JSON.stringify({ ...rec, id: "short" })) === null, "a record with a malformed id is no record");
check(parseApproval(JSON.stringify({ ...rec, kind: "delete-everything" })) === null, "an unknown kind is no record");
check(parseApproval(JSON.stringify({ ...rec, state: "maybe" })) === null, "an unknown state is no record");
check(parseApproval(JSON.stringify({ ...rec, lines: [1] })) === null, "non-text lines are no record");

// ── 3 + the store: single use, namespaced ─────────────────────────────────────
const store = stripComments(read("lib/domain/mcp/approvals.ts"));
check(/const removed = await redis\.del\(approvalKey\(syncKeyPrefix\(\), record\.id\)\)/.test(store) && /return removed === 1/.test(store), "spending an approval is a DEL whose count decides the one winner");
check(/verdict === "ok" && \(await consumeApproval\(existing, wanted\)\)/.test(store), "an approval is only spent after every binding checked out");
const keyCalls = store.match(/\b(approvalKey|approvalIndexKey)\(/g) ?? [];
const prefixedCalls = store.match(/\b(approvalKey|approvalIndexKey)\((syncKeyPrefix\(\)|prefix),/g) ?? [];
check(keyCalls.length >= 7 && keyCalls.length === prefixedCalls.length && /const prefix = syncKeyPrefix\(\);/.test(store), "every Redis key the store builds starts from syncKeyPrefix(), none without it");
check(!/\bthrow\b/.test(store), "no store operation throws into a tool call");
check((store.match(/"EX"/g) ?? []).length === 3, "every stored record has an expiry");
check(/if \(!redis\) return \{ state: "unavailable" \}/.test(store), "without Redis, asking is \"unavailable\", not a crash and not a fake approval");
check(/decideApproval\(record, decision, actorUserId, now\)/.test(store), "a decision goes through the one pure check that tests the actor first");
check(/verdict === "pending"\) return \{ state: "pending", record: existing \}/.test(store), "a retry while waiting reuses the same request instead of opening another");

// ── 5b. The only entry is a click ─────────────────────────────────────────────
const route = stripComments(read("app/api/approvals/[id]/route.ts"));
check(/export async function POST\b/.test(route) && !/export (async )?function (GET|PUT|PATCH|DELETE|HEAD)\b/.test(route) && !/export \{[^}]*\b(GET|PUT|PATCH|DELETE)\b/.test(route), "the endpoint has a POST and nothing else (a GET never decides)");
check(/const refused = foreignPostRefusal\(request\.headers\);\s*if \(refused\) return fail\(refused,/.test(route), "the decision goes through the own-page check, before anything else");
const posted = (site: string, type = "application/json") => foreignPostRefusal(new Headers({ "sec-fetch-site": site, "content-type": type }));
check(posted("same-site") === 403, "a published subdomain counts as same-site, and is refused");
check(posted("cross-site") === 403, "a cross-site request is refused");
check(posted("same-origin") === null, "the app's own page is let through");
check(posted("same-origin", "text/plain") === 415, "a request that is not JSON is refused");
check(/getCurrentSession\(\)/.test(route) && /if \(!session\) return fail\(401/.test(route), "no session, no decision");
check(/decideApprovalById\(id, session\.user\.id, decision\)/.test(route), "the actor is the signed-in account, never something the request body says");
check(/decision !== "approve" && decision !== "decline"/.test(route), "only approve or decline is accepted");
check(/isApprovalId\(id\)/.test(route), "a malformed id is refused before Redis");
check(/return fail\(404, "NOT_FOUND", UNAVAILABLE_COPY\);\s*\} catch/.test(route) && /if \(!isApprovalId\(id\)\) return fail\(404, "NOT_FOUND", UNAVAILABLE_COPY\)/.test(route), "a bad id, a missing record and someone else's record all get the same 404 and words");
const page = stripComments(read("app/approve/[id]/page.tsx"));
check(!/"use client"/.test(page) && !/decideApprovalById|decideApproval\b/.test(page), "the page is a server component and decides nothing");
check(!/dangerouslySetInnerHTML|innerHTML/.test(page + stripComments(read("app/approve/[id]/ApproveForm.tsx"))), "the page never injects HTML");
check(/record\.userId !== session\.user\.id/.test(page) && /UNAVAILABLE_COPY/.test(page), "another account's request is the same page as no request");
check(/isApprovalId\(id\)\) notFound\(\)/.test(page), "a malformed id is a 404");
check(/status === "expired"/.test(page) && /status === "approved"/.test(page) && /status === "declined"/.test(page) && page.indexOf("<ApproveForm") > page.indexOf('status === "declined"'), "the buttons only appear for a request that is still pending");
check(/robots:\s*\{\s*index:\s*false/.test(page), "the page is not indexed");
check(/“\{record\.reason\}”/.test(page) && /the reason \{record\.client\} gave/.test(page), "the AI's reason is quoted and attributed to it");
const form = stripComments(read("app/approve/[id]/ApproveForm.tsx"));
check(/method: "POST"/.test(form) && /"Content-Type": "application\/json"/.test(form) && /`\/api\/approvals\/\$\{id\}`/.test(form), "the form posts JSON to the approvals endpoint");
check(!/useEffect/.test(form) && (form.match(/onClick=\{\(\) => decide\(/g) ?? []).length === 2, "a decision is only ever made by clicking one of the two buttons");
check(/if \(phase === "sending"\) return/.test(form), "a double click can't send two decisions");
check(/PROTECTED_PREFIXES = \[[^\]]*"\/approve\/"/.test(read("proxy.ts")), "/approve/ requires sign-in (proxy)");

// ── 5c. No tool can decide ────────────────────────────────────────────────────
const mcpFiles = walk("lib/domain/mcp").filter((f) => f !== "lib/domain/mcp/approvals.ts");
check(mcpFiles.length > 10 && mcpFiles.every((f) => !/decideApprovalById/.test(read(f))), "no MCP tool, prompt or resource can decide an approval — only the signed-in page does");
const appCallers = [...walk("app"), ...walk("lib").filter((f) => !f.startsWith("lib/domain/mcp/"))].filter((f) => /decideApprovalById/.test(read(f)));
check(appCallers.length === 1 && appCallers[0] === "app/api/approvals/[id]/route.ts", "exactly one place in the app decides: the approvals endpoint");

// ── 8. The delete flow ────────────────────────────────────────────────────────
const data = stripComments(read("lib/domain/mcp/tools/data.ts"));
const del = data.slice(data.indexOf("export async function deleteRows("));
check(del.indexOf("inputRequired.elicit(") > 0 && del.indexOf("askForApproval(") > del.indexOf("inputRequired.elicit("), "form elicitation still comes first; the approval link is for clients that cannot ask");
check(/else if \(ask\.canElicit\) \{[\s\S]*?inputRequired\(\{[\s\S]*?\} else \{[\s\S]*?askForApproval\(/.test(del), "the approval is requested only in the branch where the client cannot ask");
check(/kind: "delete-rows"/.test(del) && /subject: \[databaseId, \.\.\.split\.userWritten\]/.test(del), "the approval covers the database and exactly the user's own rows — never the assistant's");
check(/tokenId: principal\.token\.id/.test(del) && /userId: scope\.userId/.test(del), "the approval is bound to this token and this account");
check(/approvalLink\(principal\.origin, approval\.record\.id\)/.test(del), "the link names the host the client actually reached");
check(/if \(approval\.state === "approved"\) \{\s*userConfirmed = true;/.test(del), "only an approved, spent approval counts as the user's confirmation");
check(/approval\.state === "declined"\) \{\s*return refuse\(/.test(del), "a declined approval deletes nothing");
check(/Ask the user to delete them in the app, or to set "AI deletes rows" to Allowed/.test(del), "without Redis the old held-rows message stays");
check(/lines: await heldRowLines\(/.test(del) && /const title = row \? deriveRowTitle\(live, row\.data\) : ""/.test(data), "the page's row lines are read from the garden, not taken from the assistant");
check(/reason: input\.reason/.test(del), "the assistant's reason travels as the reason, not as the summary");
check(/summary: `Delete \$\{split\.userWritten\.length\} row/.test(del), "the summary sentence is the garden's, built from counts and the table's own title");
check(/\.\.\.\(approvalUrl \? \{ approval: \{ state: "pending"/.test(del), "the structured result carries the link for hosts that read it");
const server = stripComments(read("lib/domain/mcp/server.ts"));

// ── 9. The trash flow: nothing goes without the user's yes ────────────────────
const organize = stripComments(read("lib/domain/mcp/tools/organize.ts"));
const trash = organize.slice(organize.indexOf("export async function trashItemsForAi("), organize.indexOf("export async function restoreItemsForAi("));
// `approvedByHost` is Scribe's: its card was already answered for this one call.
// Only its bridge sets it (scribe:guard:check), never a token request.
const confirmGate = trash.indexOf("if (accepted?.confirm !== true && principal.approvedByHost !== true) {");
check(confirmGate > 0 && trash.indexOf("applyTrash(") > confirmGate && (organize.match(/applyTrash\(/g) ?? []).length === 1, "items are trashed in one place, after the confirmation");
check(/if \(approval\.state !== "approved"\) \{\s*return refuse\(/.test(trash) && /approval\.state === "declined"\) return refuse\(/.test(trash), "declined, unavailable or unspent: nothing is trashed");
check(trash.indexOf("inputRequired.elicit(") > confirmGate && trash.indexOf("askForApproval(") > trash.indexOf("inputRequired.elicit("), "a client that can ask is used first");
check(/kind: "trash-items"/.test(trash) && /subject: plan\.coveredIds/.test(trash), "the approval covers every id that would go, so an item added later needs a new yes");
check(/summary,\s*lines: trashLines\(plan\.targets, MAX_LINES\)/.test(trash) && /reason: args\.userRequest/.test(trash), "the page's words come from the garden; the assistant's travel only as the reason");
check(/approval link/.test(server.match(/"garden_delete_rows",[\s\S]*?annotations: DESTRUCTIVE/)?.[0] ?? ""), "the delete tool's description tells the assistant about the approval link");

if (failures > 0) {
  console.error(`\nmcp:approvals:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("mcp:approvals:check — an approval is bound, single-use and expiring; only the signed-in owner can decide, by clicking; and the delete flow asks on the garden's own page only when the client cannot ask");
if (!existsSync(join(ROOT, "package.json"))) process.exit(1);
