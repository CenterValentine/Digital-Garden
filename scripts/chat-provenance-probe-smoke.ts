/**
 * Smoke: the P4-0 probe records identifiers only as hashes, and never records
 * anything else sensitive (CHAT-PROVENANCE-PLAN, step P4-0).
 *
 * The probe sits next to bearer tokens and note bodies, so what it must NOT
 * write matters more than what it does. Canaries are planted in every place a
 * leak could come from, and the summary is searched for them:
 *
 *   - the tool arguments (a note body)            → never read
 *   - the Authorization and Cookie headers         → never inspected
 *   - the client address headers                   → never listed or read
 *   - the RAW value of any id (UUID or long token) → only its 6-char hash
 *
 * and the useful half is pinned too: key paths (including those inside a JSON
 * string, which is how Codex may deliver its turn metadata), kinds, hashes that
 * match an independent sha256, `initialize` client info, batches, and a body
 * that is not JSON.
 *
 * Temporary like the probe itself: not wired into `build`. Run it directly.
 *
 * Usage: npx tsx scripts/chat-provenance-probe-smoke.ts
 */

import { createHash } from "node:crypto";
import {
  hashPrefix,
  looksLikeId,
  summarizeProbe,
  type ProbeSummary,
} from "../lib/domain/mcp/chat-provenance-probe-pure";

let failures = 0;
function check(ok: boolean, message: string): void {
  if (ok) {
    console.log(`  ok   ${message}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${message}`);
  }
}
const sha6 = (v: string): string => createHash("sha256").update(v).digest("hex").slice(0, 6);

// ── ids and canaries ────────────────────────────────────────────────────────
const SESSION = "2f6a1b9c-83d4-4e57-9a10-5c7d3e8f1a42";
const THREAD = "019b3c7e-52aa-7d10-8e4f-0a1b2c3d4e5f";
const TURN = "turn_8f3a91c2d7e0b645";
const OPENAI_SESSION = "v1/sess_Zk3u9QpL7mXa41";
const NOTE_CANARY = "CANARY_NOTE_BODY_must_never_appear";
const BEARER_CANARY = "dgmcp_CANARY_BEARER_0123456789abcdef";
const COOKIE_CANARY = "sid=CANARY_COOKIE_VALUE";
const IP_CANARY = "203.0.113.77";

const headers = {
  authorization: `Bearer ${BEARER_CANARY}`,
  cookie: COOKIE_CANARY,
  "x-forwarded-for": IP_CANARY,
  "x-real-ip": IP_CANARY,
  "user-agent": "codex-cli/0.9.1 (macOS)",
  "mcp-protocol-version": "2025-06-18",
  "content-type": "application/json",
  host: "davidvalentine.org",
  "x-codex-thread-id": THREAD,
  "x-client-note": "plain words that are not an id",
};

const toolsCall = {
  jsonrpc: "2.0",
  id: 7,
  method: "tools/call",
  params: {
    name: "garden_write_note",
    arguments: { title: "Planting plan", content: NOTE_CANARY },
    _meta: {
      "openai/session": OPENAI_SESSION,
      "openai/locale": "en-US",
      "x-codex-turn-metadata": JSON.stringify({ session_id: SESSION, turn_id: TURN, sandbox: "workspace-write" }),
      progressToken: 42,
    },
  },
};

const [call] = summarizeProbe({ headers, body: toolsCall });
const everything = JSON.stringify(call);

console.log("tools/call");
check(call !== undefined, "a tools/call produces a summary");
check(call?.method === "tools/call" && call?.tool === "garden_write_note", "method and tool NAME are recorded");
check(call?.ua.startsWith("codex-cli/0.9.1") === true && call?.proto === "2025-06-18", "user-agent and protocol version are recorded as labels");

console.log("never recorded");
for (const [label, canary] of [
  ["the note body (tool arguments)", NOTE_CANARY],
  ["the bearer token", BEARER_CANARY],
  ["the cookie value", COOKIE_CANARY],
  ["the client address", IP_CANARY],
  ["a raw session UUID", SESSION],
  ["a raw thread UUID", THREAD],
  ["a raw turn id", TURN],
  ["a raw openai session id", OPENAI_SESSION],
] as const) {
  check(!everything.includes(canary), `${label} does not appear`);
}
check(!/authorization|cookie|x-forwarded-for|x-real-ip/i.test(call?.hdrNames ?? ""), "denied and address headers are not even listed by name");

console.log("what it does record");
check(call?.hdrNames.includes("x-codex-thread-id") === true, "a non-boring header is listed by name");
check(call?.hdrIds.includes(`x-codex-thread-id=${sha6(THREAD)}`) === true, "its id value is recorded as the 6-char hash (matches an independent sha256)");
check(call?.metaIds.includes(`openai/session=${sha6(OPENAI_SESSION)}`) === true, "_meta['openai/session'] is recorded as a hash");
check(call?.metaIds.includes(`x-codex-turn-metadata.session_id=${sha6(SESSION)}`) === true, "an id INSIDE a JSON string is found, with its path");
check(call?.metaIds.includes(`x-codex-turn-metadata.turn_id=${sha6(TURN)}`) === true, "a non-UUID id inside the JSON is found too");
check(call?.metaPaths.includes("openai/locale=str5") === true, "a plain value is recorded by kind and length only");
check(call?.metaPaths.includes("progressToken=num") === true, "a number is recorded as a number");
check(call?.metaPaths.includes("x-codex-turn-metadata.sandbox=") === true && !everything.includes("workspace-write"), "a word inside the JSON is a kind, not a value");
check(!call?.hdrNames.includes("host") && !call?.hdrNames.includes("content-type"), "boring transport headers are not listed");

console.log("initialize, batches, bad input");
const [init] = summarizeProbe({
  headers,
  body: {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", clientInfo: { name: "claude-ai", version: "0.1.0" }, capabilities: {} },
  },
});
check(init?.client === "claude-ai@0.1.0", "initialize records the client name and version");

const batch = summarizeProbe({
  headers,
  body: [toolsCall, { jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: 9, method: "tools/list" }],
});
check(batch.length === 2, "a batch yields one summary per request and skips notifications");
check(summarizeProbe({ headers, body: "not an object" }).length === 0, "a non-object body yields nothing and does not throw");
check(summarizeProbe({ headers, body: null }).length === 0, "a null body yields nothing and does not throw");
check(Array.isArray(summarizeProbe({ headers: new Headers({ "x-session-id": SESSION }), body: toolsCall })), "a real Headers object is accepted");

console.log("id detection");
check(looksLikeId(SESSION) && looksLikeId(TURN) && looksLikeId(OPENAI_SESSION.replace("v1/", "")), "UUIDs and long mixed tokens look like ids");
check(!looksLikeId("en-US") && !looksLikeId("workspace-write") && !looksLikeId("2025-06-18"), "short words, plain words and dates do not");
check(hashPrefix("abc") === sha6("abc") && hashPrefix("abc").length === 6, "the hash is a 6-character sha256 prefix");

const urlOnly: ProbeSummary | undefined = summarizeProbe({
  headers: {},
  body: { method: "tools/call", params: { name: "x", _meta: { origin: `https://chatgpt.com/c/${SESSION}` } } },
})[0];
check(urlOnly?.metaPaths.includes("origin=url(https://chatgpt.com)") === true && urlOnly?.metaIds.includes(`origin#0=${sha6(SESSION)}`) === true, "a chat URL records its host and the hash of the id in its path");
check(!JSON.stringify(urlOnly).includes(SESSION), "…and not the id itself");

if (failures > 0) {
  console.error(`\nchat-provenance probe smoke: ${failures} failure(s)`);
  process.exit(1);
}
console.log("\nchat-provenance probe smoke: all checks passed");
