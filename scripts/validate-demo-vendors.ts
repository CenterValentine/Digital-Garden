/**
 * `pnpm demos:vendors:check` — Live Demo outbound actions and inbound hooks
 * (LIVE-DEMOS-PLAN L4, §15).
 *
 *   1. Vendor profiles: live keys refused, key shapes recognised, account
 *      probes read correctly, production never allowed (§15.8 layers 1–2).
 *   2. Declarations: email can't become an open relay, vendor calls stay on
 *      their profile's paths (no DELETE, no billing/admin paths, no
 *      dot-segment escape), responses pass declared scalars only, error text
 *      is scrubbed of keys.
 *   3. Verifiers: each checked against the vendor's DOCUMENTED scheme,
 *      computed here independently with node:crypto — plus tampering, stale
 *      timestamps, wrong secrets.
 *   4. Hooks: no hook without a verifier; database XOR workflow.
 *   5. Runtime order (source): runVendor's checks before fetch; hooks verify
 *      before parsing and claim the event id before writing; the gateway
 *      routes hooks and logs created records.
 *   6. Preflight: vendor secrets in site files block.
 *
 * Mutation-tested (see the PR).
 */

import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { accountAllowed, liveKeyVendor, vendorForKey, VENDOR_PROFILES, VENDOR_LIMITS } from "../extensions/live-demos/lib/vendors";
import {
  emailRecipients,
  fillBodyTemplate,
  fillVendorPath,
  formEncode,
  parseHooks,
  parseInputs,
  pickResponse,
  readEventPath,
  scrubSecret,
  validateInputs,
} from "../extensions/live-demos/lib/outbound";
import { parseDemoActionsFile } from "../extensions/live-demos/lib/actions";
import { verifyWebhook, webhookEventId } from "../extensions/live-demos/lib/verifiers";
import { preflightDemo } from "../extensions/live-demos/lib/preflight";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
const read = (path: string) => readFileSync(path, "utf8");
const parse = (actions: unknown, hooks?: unknown) => parseDemoActionsFile(JSON.stringify(hooks === undefined ? { actions } : { actions, hooks }));

// ── 1. Profiles ────────────────────────────────────────────────────────────
console.log("1. vendor profiles");
check("live keys are recognised and refused; test keys are identified for the probe", () => {
  for (const live of ["sk_live_abc123", "rk_live_abc123", "pk_live_abc123", "  sk_live_x  "]) assert.equal(liveKeyVendor(live), "stripe", live);
  for (const test of ["sk_test_abc123", "pat-na1-0000", "plain"]) assert.equal(liveKeyVendor(test), null, test);
  assert.equal(vendorForKey("sk_test_51Habc"), "stripe");
  assert.equal(vendorForKey("pat-na1-" + "12345678-aaaa-bbbb-cccc-1234567890ab"), "hubspot");
  assert.equal(vendorForKey("dG9rOjEyMw=="), null, "Intercom has no key shape: probed at first use");
});
check("probes read the account and its kind; HubSpot STANDARD portals are production", () => {
  assert.deepEqual(VENDOR_PROFILES.stripe.probe.parse({ id: "acct_1", settings: { dashboard: { display_name: "Demo Co" } } }), { accountId: "acct_1", kind: "test", label: "Demo Co" });
  const hs = (accountType: string) => VENDOR_PROFILES.hubspot.probe.parse({ portalId: 123, accountType })?.kind;
  assert.equal(hs("DEVELOPER_TEST"), "test");
  assert.equal(hs("SANDBOX"), "sandbox");
  assert.equal(hs("STANDARD"), "production");
  assert.equal(hs("APP_DEVELOPER"), "unknown");
  assert.equal(VENDOR_PROFILES.intercom.probe.parse({ app: { id_code: "abc12def", name: "W" } })?.kind, "unknown", "Intercom can't prove a test workspace");
  for (const p of Object.values(VENDOR_PROFILES)) assert.equal(p.probe.parse(null), null, `${p.id}: junk → null`);
});
check("production is never allowed, even listed; unknown accounts only when listed", () => {
  assert.equal(accountAllowed("production", true).ok, false);
  assert.equal(accountAllowed("unknown", false).ok, false);
  assert.equal(accountAllowed("unknown", true).ok, true);
  assert.equal(accountAllowed("test", false).ok, true);
  assert.equal(accountAllowed("sandbox", false).ok, true);
});
check("limits: per-account cap above per-demo caps; a pin goes stale in a day", () => {
  assert.ok(VENDOR_LIMITS.perAccountPerDay > VENDOR_LIMITS.perDemoPerDayMax);
  assert.equal(VENDOR_LIMITS.pinMaxAgeMs, 86_400_000);
  for (const p of Object.values(VENDOR_PROFILES)) assert.ok(p.baseUrl.startsWith("https://") && !p.baseUrl.endsWith("/"), p.id);
});

// ── 2. Declarations ────────────────────────────────────────────────────────
console.log("2. declarations");
check("inputs are strict: undeclared fields, objects and bad types are refused by name", () => {
  const errors: string[] = [];
  const inputs = parseInputs({ email: "email", plan: ["free", "pro"], note: "text?" }, "x", errors);
  assert.deepEqual(errors, []);
  assert.deepEqual(validateInputs(inputs, { email: "a@b.co", plan: "pro" }).errors, []);
  const bad = validateInputs(inputs, { email: "nope", plan: "gold", extra: 1 }).errors.join(" ");
  assert.match(bad, /"extra" isn't an input/);
  assert.match(bad, /email must be an email/);
  assert.match(bad, /plan must be one of/);
  assert.ok(validateInputs(inputs, { email: { $ne: 1 }, plan: "pro" }).errors.length > 0, "no objects");
});
check("email: recipients come from the file; a visitor's address only inside allowDomains", () => {
  const open = parse({ mail: { kind: "email", input: { email: "email" }, toInput: "email", subject: "Hi" } });
  assert.ok(open.errors.some((e) => /allowDomains/.test(e)), "toInput without allowDomains is an open relay");
  const ok = parse({ mail: { kind: "email", input: { email: "email" }, to: ["owner@example.com"], toInput: "email", allowDomains: ["acme.com"], subject: "Lead {email}" } });
  assert.deepEqual(ok.errors, []);
  const email = ok.actions[0].email!;
  assert.deepEqual(emailRecipients(email, { email: "pat@acme.com" }).to, ["owner@example.com", "pat@acme.com"]);
  assert.ok(emailRecipients(email, { email: "pat@evil.com" }).error);
  assert.ok(parse({ m: { kind: "email", to: ["a@b.co"], subject: "x", bcc: ["z@z.z"] } }).errors.some((e) => /unknown setting "bcc"/.test(e)));
});
check("vendor calls: profile paths only — no DELETE, no billing/admin paths, :params need inputs", () => {
  const call = (spec: Record<string, unknown>) => parse({ v: { kind: "vendor", secret: "KEY", ...spec } }).errors.join(" ");
  assert.equal(call({ profile: "stripe", method: "POST", path: "/v1/customers", input: { email: "email" }, body: { email: "{input.email}" }, response: ["id"] }), "");
  assert.match(call({ profile: "stripe", method: "DELETE", path: "/v1/customers/:id", input: { id: "text" } }), /no DELETE/);
  assert.match(call({ profile: "stripe", path: "/v1/payouts" }), /outside what a demo may call/);
  assert.match(call({ profile: "stripe", path: "/v2/anything" }), /may call \/v1\//);
  assert.match(call({ profile: "hubspot", path: "/settings/v3/users" }), /may call|outside/);
  assert.match(call({ profile: "intercom", path: "/admins" }), /may call|outside/);
  assert.match(call({ profile: "stripe", path: "/v1/customers/:id" }), /needs an input called "id"/);
  assert.match(call({ profile: "stripe", path: "/v1/../payouts" }), /"path" is the API path/);
  assert.match(call({ profile: "salesforce", path: "/x" }), /"profile" is one of/);
  assert.match(call({ profile: "stripe", path: "/v1/customers", secret: "sk_test_abcdef" }), /NAME of an entry/);
});
check("filled paths can't add segments, queries or dot-segments", () => {
  assert.equal(fillVendorPath("/v1/customers/:id", { id: "cus_123" }).path, "/v1/customers/cus_123");
  for (const evil of ["..", ".", "a/b", "a?b=c", "a#b", "", "%2e%2e"]) assert.ok(fillVendorPath("/v1/customers/:id/balance", { id: evil }).error, evil);
});
check("bodies: typed inputs fill whole leaves, text fills templates, Stripe form-encodes nested", () => {
  const body = fillBodyTemplate({ email: "{input.email}", qty: "{input.n}", name: "Lead: {name}", empty: "{nothing}" }, { email: "a@b.co", n: 3, name: "Pat" });
  assert.deepEqual(body, { email: "a@b.co", qty: 3, name: "Lead: Pat" });
  assert.equal(formEncode({ metadata: { dg_demo: "acme" }, items: [{ price: "p_1" }] }).toString(), "metadata%5Bdg_demo%5D=acme&items%5B0%5D%5Bprice%5D=p_1");
});
check("responses pass declared scalar leaves only; error text is scrubbed of keys", () => {
  const vendorJson = { id: "cus_1", email: "a@b.co", secret_field: "x", address: { city: "Provo", line1: "1 Main" }, list: [{ id: 1, deep: { a: 1 } }, { id: 2 }] };
  assert.deepEqual(pickResponse(vendorJson, ["id", "address.city", "list[].id"]), { id: "cus_1", address: { city: "Provo" }, list: [{ id: 1 }, { id: 2 }] });
  assert.deepEqual(pickResponse(vendorJson, ["address"]), { address: null }, "an object at a leaf never passes through whole");
  assert.deepEqual(pickResponse(vendorJson, []), {});
  // A key with no recognisable shape (Intercom): only the exact-value scrub can catch it.
  const key = "intercomOpaqueToken_8f3a91c2";
  const scrubbed = scrubSecret(`Invalid token ${key} (also sk_live_zzzzzzzzzz and pat-na1-12345678-aaaa)`, key);
  assert.ok(!scrubbed.includes(key) && !scrubbed.includes("sk_live_zzzz") && !scrubbed.includes("pat-na1-12345678"), scrubbed);
});

// ── 3. Verifiers against the documented schemes ────────────────────────────
console.log("3. verifiers");
// Vendor-shaped fixtures are built at runtime so secret scanning never reads one as a leaked key.
const SECRET = "whsec_" + "test_secret_value_1234567890";
const BODY = JSON.stringify({ id: "evt_1", type: "customer.created", data: { object: { email: "a@b.co" } } });
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const T = Math.floor(NOW / 1000);
const hmacHex = (alg: string, data: string) => createHmac(alg, SECRET).update(data).digest("hex");
const hmacB64 = (alg: string, data: string) => createHmac(alg, SECRET).update(data).digest("base64");
const verify = (verifier: Parameters<typeof verifyWebhook>[0]["verifier"], headers: Record<string, string>, opts: { body?: string; now?: number; secret?: string; url?: string; header?: string } = {}) =>
  verifyWebhook({ verifier, secret: opts.secret ?? SECRET, rawBody: opts.body ?? BODY, headers: new Headers(headers), publicUrl: opts.url ?? "https://thinketh.is/api/x", method: "POST", header: opts.header ?? null, now: opts.now ?? NOW });

// The documented headers, built here from the vendors' docs — not from signForTest.
const DOCUMENTED: Record<string, (body: string, t: number) => Record<string, string>> = {
  // Stripe: Stripe-Signature t=<unix>,v1=hex(HMAC-SHA256(secret, "<t>.<body>")), 5-minute tolerance.
  stripe: (body, t) => ({ "Stripe-Signature": `t=${t},v1=${hmacHex("sha256", `${t}.${body}`)}` }),
  // Calendly: Calendly-Webhook-Signature t=<unix>,v1=hex(HMAC-SHA256(key, "<t>.<body>")), 3-minute tolerance.
  calendly: (body, t) => ({ "Calendly-Webhook-Signature": `t=${t},v1=${hmacHex("sha256", `${t}.${body}`)}` }),
  // Zendesk: base64(HMAC-SHA256(secret, timestamp + body)) with the timestamp header.
  zendesk: (body, t) => {
    const ts = new Date(t * 1000).toISOString();
    return { "X-Zendesk-Webhook-Signature": hmacB64("sha256", ts + body), "X-Zendesk-Webhook-Signature-Timestamp": ts };
  },
  // HubSpot v3: base64(HMAC-SHA256(clientSecret, method + uri + body + timestamp_ms)), 5 minutes.
  "hubspot-v3": (body, t) => ({ "X-HubSpot-Signature-v3": hmacB64("sha256", `POST${"https://thinketh.is/api/x"}${body}${t * 1000}`), "X-HubSpot-Request-Timestamp": String(t * 1000) }),
  // Intercom: X-Hub-Signature: sha1=hex(HMAC-SHA1(client_secret, body)).
  "intercom-sha1": (body) => ({ "X-Hub-Signature": `sha1=${hmacHex("sha1", body)}` }),
};
check("each verifier accepts its vendor's documented signature", () => {
  for (const [verifier, sign] of Object.entries(DOCUMENTED)) {
    const result = verify(verifier as never, sign(BODY, T));
    assert.ok(result.ok, `${verifier}: ${result.reason}`);
  }
  assert.ok(verify("shared-header", { "x-flow-secret": SECRET }, { header: "x-flow-secret" }).ok);
});
check("a tampered body, a wrong secret and a missing header all fail", () => {
  for (const [verifier, sign] of Object.entries(DOCUMENTED)) {
    const headers = sign(BODY, T);
    assert.ok(!verify(verifier as never, headers, { body: BODY.replace("a@b.co", "x@b.co") }).ok, `${verifier}: tampered body`);
    assert.ok(!verify(verifier as never, headers, { secret: `${SECRET}x` }).ok, `${verifier}: wrong secret`);
    assert.ok(!verify(verifier as never, {}).ok, `${verifier}: no header`);
  }
  assert.ok(!verify("shared-header", { "x-flow-secret": `${SECRET}x` }, { header: "x-flow-secret" }).ok);
  assert.ok(!verify("shared-header", { "x-other": SECRET }, { header: "x-flow-secret" }).ok);
  assert.ok(!verify("hubspot-v3", DOCUMENTED["hubspot-v3"](BODY, T), { url: "https://evil.example/api/x" }).ok, "hubspot signs the URL");
});
check("timestamps outside each vendor's window fail (replays); Intercom relies on the event-id dedupe", () => {
  const windows: Record<string, number> = { stripe: 300, calendly: 180, zendesk: 300, "hubspot-v3": 300 };
  for (const [verifier, seconds] of Object.entries(windows)) {
    const sign = DOCUMENTED[verifier];
    assert.ok(verify(verifier as never, sign(BODY, T - seconds + 5)).ok, `${verifier}: inside the window`);
    assert.ok(!verify(verifier as never, sign(BODY, T - seconds - 5)).ok, `${verifier}: stale`);
    assert.ok(!verify(verifier as never, sign(BODY, T + seconds + 5)).ok, `${verifier}: from the future`);
  }
  assert.equal(webhookEventId("stripe", BODY, new Headers(), JSON.parse(BODY)), "evt_1");
  assert.equal(webhookEventId("intercom-sha1", BODY, new Headers(), JSON.parse(BODY)), "evt_1");
  assert.match(webhookEventId("calendly", BODY, new Headers(), JSON.parse(BODY)), /^sha256:/);
  assert.equal(webhookEventId("zendesk", BODY, new Headers({ "x-zendesk-webhook-invocation-id": "inv_9" }), {}), "inv_9");
});

// ── 4. Hooks ───────────────────────────────────────────────────────────────
console.log("4. hooks");
check("no hook without a verifier; a database OR a workflow; secrets are names", () => {
  const errs = (hook: Record<string, unknown>) => {
    const errors: string[] = [];
    parseHooks({ h: hook }, errors);
    return errors.join(" ");
  };
  assert.equal(errs({ verifier: "stripe", secret: "HOOK", database: "Leads", fields: { Email: "data.object.email" } }), "");
  assert.match(errs({ secret: "HOOK", database: "Leads", fields: {} }), /no signature check can't be saved/);
  assert.match(errs({ verifier: "none", secret: "HOOK", workflow: "W" }), /no signature check/);
  assert.match(errs({ verifier: "stripe", secret: "HOOK", database: "Leads", workflow: "W", fields: {} }), /not both/);
  assert.match(errs({ verifier: "stripe", secret: "HOOK" }), /not both/);
  assert.match(errs({ verifier: "shared-header", secret: "HOOK", workflow: "W" }), /needs "header"/);
  assert.match(errs({ verifier: "stripe", secret: "whsec abc", workflow: "W" }), /NAME of the .env entry/);
  assert.match(errs({ verifier: "stripe", secret: "whsec_" + "abcdefghijklmnop", workflow: "W" }), /NAME of the .env entry/, "a pasted signing secret is not a name");
  assert.match(errs({ verifier: "stripe", secret: "HOOK", database: "Leads", fields: { Email: "data[].x" } }), /dotted path/);
  assert.equal(readEventPath(JSON.parse(BODY), "data.object.email"), "a@b.co");
  assert.equal(readEventPath(JSON.parse(BODY), "data.object"), null, "objects never land in a cell whole");
  assert.ok(parse({ a: { kind: "db.read", database: "x", fields: ["a"] } }, { "Bad Name": { verifier: "stripe" } }).errors.some((e) => /lowercase/.test(e)));
});

// ── 5. Runtime order ───────────────────────────────────────────────────────
console.log("5. runtime order");
const outbound = read("extensions/live-demos/server/outbound.ts");
const runVendor = outbound.slice(outbound.indexOf("export async function runVendor"), outbound.indexOf("export function logVendorRecord"));
const pos = (s: string) => {
  const i = runVendor.indexOf(s);
  assert.ok(i >= 0, `runVendor must contain: ${s}`);
  return i;
};
check("runVendor: kill switch → inputs → key → live-key refusal → pin (re-probed daily) → account allowed → caps → path re-check → fetch", () => {
  const order = [
    "getPlatformSetting(VENDOR_SWITCH[call.profile])",
    "validateInputs(action.input ?? [], body)",
    "readDemoSecret(demo, call.secret)",
    "liveKeyVendor(secret.value)",
    "VENDOR_LIMITS.pinMaxAgeMs",
    "pinAllowed(demo.ownerId, pin)",
    "`demo-vendor-day:",
    "`demo-vendor-acct:",
    "url.pathname !== filled.path",
    "await fetch(url",
  ].map(pos);
  for (let i = 1; i < order.length; i++) assert.ok(order[i - 1] < order[i], `step ${i} out of order`);
  assert.ok(/const allowed = await pinAllowed\(demo\.ownerId, pin\);\s*if \(!allowed\.ok\) return \{ status: 403/.test(runVendor), "a disallowed account stops the call");
  assert.ok(/if \(!probed\.pin\) return \{ status: 502/.test(runVendor), "no pin, no call");
  assert.ok(/redirect: "manual"/.test(runVendor) && /signal: controller\.signal/.test(runVendor), "no redirects followed; a timeout");
  assert.ok(/readCapped\(res, VENDOR_LIMITS\.responseMaxBytes\)/.test(runVendor), "responses are size-capped");
  assert.ok(/body: pickResponse\(json, call\.response\)/.test(runVendor), "only declared fields reach the page");
});
check("a key is sent once, in the Authorization header, and never logged or returned", () => {
  assert.equal((outbound.match(/secret\.value/g) ?? []).length, (outbound.match(/Authorization: `Bearer \$\{secret\.value\}`|liveKeyVendor\(secret\.value\)|scrubSecret\([^)]*secret\.value\)|!secret\.value/g) ?? []).length, "every use of the value is one of the allowed four");
  assert.ok(!/logger\.[a-z]+\([^)]*secret/.test(outbound));
});
check("hooks: verify before parsing, claim the event id before writing, release the claim on failure", () => {
  const hooks = read("extensions/live-demos/server/hooks.ts");
  const verifyAt = hooks.indexOf("verifyWebhook(");
  assert.ok(verifyAt > 0 && verifyAt < hooks.indexOf("JSON.parse(rawBody)"), "rule 5: verify first");
  assert.ok(hooks.indexOf("await request.text()") < verifyAt, "rule 1: the raw body is what's verified");
  const claimAt = hooks.indexOf("dedupeKey },");
  assert.ok(claimAt > 0 && claimAt < hooks.indexOf("dispatchWorkflowFromContent(") && claimAt < hooks.indexOf("createRows("), "rule 3: claim before work");
  assert.ok(/code === "P2002"\) return reply\(200, \{ ok: true, duplicate: true \}\)/.test(hooks), "a replay answers 200 and writes nothing");
  assert.ok(/demoOwnsWorkflow\(demo, hook\.workflowId\)/.test(hooks) && /demoOwnsDatabase\(demo, hook\.databaseId\)/.test(hooks), "the fence on every event");
  assert.ok(/PER_APP_VERIFIERS\.includes\(hook\.verifier\)/.test(hooks), "per-app vendors don't arrive on a per-demo URL");
  assert.ok(/dedupeKey: null/.test(hooks), "a failed event releases its claim so the retry can land");
});
check("the gateway routes /_dg/hooks/ and logs vendor latency and created records", () => {
  const gateway = read("extensions/live-demos/server/gateway.ts");
  assert.ok(/pathname\.startsWith\(DG_HOOKS_PREFIX\)[\s\S]*?serveDemoHook\(request, resolved\.demo, name\)/.test(gateway));
  assert.ok(/logEvent\(demo, "action", alias, request, visitor\.id, result\.outcome, result\.reason, result\.latencyMs\)/.test(gateway));
  assert.ok(/if \(result\.record\) logVendorRecord\(demo, alias, result\.record\)/.test(gateway));
  const workflowRun = outbound.slice(outbound.indexOf("export async function runWorkflow"), outbound.indexOf("// ── vendor"));
  assert.ok(workflowRun.indexOf("demoOwnsWorkflow(") < workflowRun.indexOf("dispatchWorkflowFromContent("), "the workflow fence before dispatch");
  const email = outbound.slice(outbound.indexOf("export async function runEmail"), outbound.indexOf("function hashValues"));
  assert.ok(email.indexOf('getPlatformSetting("liveDemos.emailActions")') < email.indexOf("sendEmail("));
  assert.ok(email.indexOf("emailRecipients(action.email, values)") < email.indexOf("sendEmail("));
  assert.ok(/category: "demo"/.test(email), "demo mail is its own category (suppressions apply)");
});

// ── 6. Preflight ───────────────────────────────────────────────────────────
console.log("6. preflight");
check("vendor secrets in a site file block publishing; a live publishable key warns", () => {
  const plan = { entries: [{ path: "index.html" }], collisions: [], invalid: [], skipped: [] } as unknown as Parameters<typeof preflightDemo>[0];
  const issues = (text: string) => preflightDemo(plan, [{ path: "index.html", size: text.length, text }]).issues;
  const blocked = (text: string) => issues(text).some((i) => i.code === "secret-in-file");
  assert.ok(blocked("const k = '" + "whsec_" + "abcdefghijklmnopqrstuvwxyz12'"));
  assert.ok(blocked("token: pat-na1-" + "12345678-aaaa-bbbb-cccc-1234567890ab"));
  assert.ok(blocked("Bearer dG9rOjEyMzQ1Njc4OTBhYmNkZWZnaGlqa2xtbm9wcXJzdHV2"));
  assert.ok(blocked("sk_test_51Habcdefghijklmnopqrst"));
  assert.ok(!blocked("pk_test_51Habcdefghijklmnopqrst"), "test publishable keys are fine in a page");
  assert.ok(issues("pk_live_51Habcdefghijklmnopqrst").some((i) => i.code === "public-key" && i.severity === "warn"));
});

console.log(`\ndemos:vendors:check passed (${passed} checks)`);
