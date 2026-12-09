/**
 * `pnpm env:secrets:check` — `.env` values never leave the server (LIVE-DEMOS-PLAN L4, §15.3).
 *
 *   1. The pure rules (executed): edits, renames, removals, the pin dropping
 *      when a value changes, masked hints, and the one reader text (names only).
 *   2. ONE decrypt module: only `lib/domain/env/server/secrets.ts` touches
 *      `EnvPayload.ciphertext` or decrypts it, and only the Live Demos server
 *      modules that need a value import its value functions.
 *   3. Every egress seam reads names: AI reads, MCP reads, share pages,
 *      duplicate (copies ciphertext as stored), the generic create route
 *      (empty — no value rides a create body), search (names).
 *   4. The editor routes: no route returns a value except the audited reveal.
 *
 * Mutation-tested (see the PR).
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  applyEnvEdits,
  describeEnvForReader,
  envSearchText,
  envValueHint,
  isEnvName,
  viewEnvEntries,
  ENV_MAX_ENTRIES,
  type EnvSecrets,
} from "../lib/domain/env/entries";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
const read = (path: string) => readFileSync(path, "utf8");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "generated" || name.startsWith(".") || / 2$/.test(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

// ── 1. Pure rules ──────────────────────────────────────────────────────────
console.log("1. entries");
const now = new Date("2026-12-09T12:00:00Z");
const base: EnvSecrets = {
  STRIPE_KEY: { type: "value", value: "sk_test_abcdefghijklmnop1234", updatedAt: "2026-12-01T00:00:00Z", pin: { vendor: "stripe", accountId: "acct_1", kind: "test", checkedAt: "2026-12-01T00:00:00Z" } },
  HOOK_SECRET: { type: "value", value: "whsec_short", updatedAt: "2026-12-01T00:00:00Z" },
};

check("names are shell-style; bad names are refused by name", () => {
  assert.ok(isEnvName("STRIPE_KEY") && isEnvName("_x") && isEnvName("a1"));
  for (const bad of ["1ABC", "A-B", "A B", "", "A".repeat(65), "Ä"]) assert.ok(!isEnvName(bad), bad);
  assert.match(applyEnvEdits(base, [{ name: "BAD-NAME", value: "x" }], now).error ?? "", /BAD-NAME/);
});
check("a changed value drops its account pin; the same value keeps it", () => {
  const changed = applyEnvEdits(base, [{ name: "STRIPE_KEY", value: "sk_test_zzzzzzzzzzzzzzzz9999" }], now).secrets!;
  assert.equal(changed.STRIPE_KEY.pin, undefined, "a new key must be probed again (§15.8)");
  assert.equal(changed.STRIPE_KEY.updatedAt, now.toISOString());
  const same = applyEnvEdits(base, [{ name: "STRIPE_KEY", value: base.STRIPE_KEY.value }], now).secrets!;
  assert.deepEqual(same.STRIPE_KEY.pin, base.STRIPE_KEY.pin);
});
check("rename keeps the value; collisions, missing sources and valueless adds are refused", () => {
  const renamed = applyEnvEdits(base, [{ name: "STRIPE_SECRET", renameFrom: "STRIPE_KEY" }], now).secrets!;
  assert.equal(renamed.STRIPE_SECRET.value, base.STRIPE_KEY.value);
  assert.equal(renamed.STRIPE_KEY, undefined);
  assert.ok(applyEnvEdits(base, [{ name: "HOOK_SECRET", renameFrom: "STRIPE_KEY" }], now).error);
  assert.ok(applyEnvEdits(base, [{ name: "X", renameFrom: "NOPE" }], now).error);
  assert.ok(applyEnvEdits(base, [{ name: "NEW_ONE" }], now).error, "an add needs a value");
  const removed = applyEnvEdits(base, [{ name: "HOOK_SECRET", remove: true }], now).secrets!;
  assert.deepEqual(Object.keys(removed), ["STRIPE_KEY"]);
  assert.ok(applyEnvEdits(base, [{ name: "BIG", value: "x".repeat(8_193) }], now).error);
  const many: EnvSecrets = {};
  for (let i = 0; i < ENV_MAX_ENTRIES; i++) many[`K${i}`] = { type: "value", value: "v", updatedAt: "" };
  assert.ok(applyEnvEdits(many, [{ name: "ONE_MORE", value: "v" }], now).error);
});
check("the editor view never carries a value: a hint of at most four characters", () => {
  const view = viewEnvEntries(base);
  const text = JSON.stringify(view);
  assert.ok(!text.includes(base.STRIPE_KEY.value) && !text.includes("abcdefghijklmnop"), "no value or long fragment in the view");
  assert.ok(!text.includes("whsec_short"));
  assert.equal(envValueHint("sk_test_abcdefghijklmnop1234"), "••••1234");
  assert.equal(envValueHint("short"), "••••", "short values show nothing at all");
  assert.ok(view.every((v) => !("value" in v)));
});
check("the one reader text and the search text are names only", () => {
  const text = describeEnvForReader(Object.keys(base));
  assert.match(text, /HOOK_SECRET, STRIPE_KEY/);
  assert.ok(!text.includes("sk_test") && !text.includes("whsec"));
  assert.equal(envSearchText(["B", "A"]), "A B");
});

// ── 2. One decrypt module ──────────────────────────────────────────────────
console.log("2. one decrypt module");
const SECRETS_MODULE = "lib/domain/env/server/secrets.ts";
const files = ["app", "lib", "extensions", "components", "server", "state"].flatMap((d) => walk(d));
check("only secrets.ts touches EnvPayload.ciphertext or decrypts it", () => {
  const offenders = files.filter((f) => f !== SECRETS_MODULE && /envPayload[\s\S]{0,200}ciphertext|ciphertext:\s*true/.test(read(f)));
  assert.deepEqual(offenders, [], `ciphertext read outside ${SECRETS_MODULE}`);
  const secrets = read(SECRETS_MODULE);
  assert.ok(secrets.startsWith("/**") && secrets.includes('import "server-only"'));
  assert.ok(/openEnvSecrets[\s\S]*content: \{ ownerId, deletedAt: null, contentType: "env" \}/.test(secrets), "a value opens only for its owner, live, typed env");
});
const VALUE_FUNCTIONS = /\b(openEnvSecrets|sealEnvSecrets|pinEnvEntry)\b/;
const ALLOWED_VALUE_IMPORTERS = new Set(["extensions/live-demos/server/env.ts", SECRETS_MODULE]);
check("only the Live Demos env module imports the value functions", () => {
  const importers = files.filter((f) => !ALLOWED_VALUE_IMPORTERS.has(f) && VALUE_FUNCTIONS.test(read(f)));
  assert.deepEqual(importers, []);
  const env = read("extensions/live-demos/server/env.ts");
  // Its value-returning exports: readDemoSecret (server-side runners), revealEnvValue (audited).
  assert.ok(/export async function revealEnvValue[\s\S]*?auditLog\.create\(\{[\s\S]*?action: "env\.reveal"[\s\S]*?details: \{ name \}/.test(env), "reveal is audited with the NAME only");
  const revealBody = env.slice(env.indexOf("export async function revealEnvValue"));
  assert.ok(revealBody.indexOf("auditLog.create") < revealBody.indexOf("return { value: entry.value }"), "logged before it is returned");
});
check("readDemoSecret's callers are the gateway runners, hooks and the owner's record cleanup", () => {
  const callers = files.filter((f) => /readDemoSecret\(/.test(read(f)) && f !== "extensions/live-demos/server/env.ts").sort();
  assert.deepEqual(callers, ["extensions/live-demos/server/hooks.ts", "extensions/live-demos/server/outbound.ts", "extensions/live-demos/server/records.ts"]);
});

// ── 3. Egress seams ────────────────────────────────────────────────────────
console.log("3. every egress seam reads names");
check("AI reads and MCP reads render names only", () => {
  const ai = read("lib/domain/ai/tools/registry.ts");
  assert.ok(/env: async \(\) => `\$\{header\}\\n\\n\$\{describeEnvForReader\(await loadEnvNames\(contentId\)\)\}`/.test(ai));
  const mcp = read("lib/domain/mcp/tools/read.ts");
  const envCase = mcp.slice(mcp.indexOf('case "env"'), mcp.indexOf("default:", mcp.indexOf('case "env"')));
  assert.ok(envCase.includes("loadEnvNames") && envCase.includes("describeEnvForReader") && !VALUE_FUNCTIONS.test(envCase));
});
check("share pages refuse .env; duplicate copies ciphertext as stored; create starts empty", () => {
  assert.ok(/content\.contentType === "env"\) \{\s*notFound\(\);/.test(read("app/share/[id]/page.tsx")));
  const dup = read("app/api/content/content/duplicate/route.ts");
  assert.ok(dup.includes("duplicateEnvPayloadCreate") && !VALUE_FUNCTIONS.test(dup));
  const create = read("app/api/content/content/route.ts");
  const branch = create.slice(create.indexOf('requestedContentType === "env"'), create.indexOf("} else if", create.indexOf('requestedContentType === "env"')));
  assert.ok(/payloadData = \{ envPayload: \{ create: emptyEnvPayloadCreate\(\) \} \}/.test(branch), "a create body never carries a value");
  assert.ok(!/body\./.test(branch.replace(/\/\/.*$/gm, "")));
});
check("search text is the names, written with every seal", () => {
  const secrets = read(SECRETS_MODULE);
  assert.ok(/sealEnvSecrets[\s\S]*?\$transaction\(\[[\s\S]*?searchText: envSearchText\(names\)/.test(secrets));
});

// ── 4. Routes ──────────────────────────────────────────────────────────────
console.log("4. routes");
check("editor routes: values go in through PATCH, out only through the audited reveal", () => {
  const routes = read("extensions/live-demos/server/env-routes.ts");
  assert.ok((routes.match(/requireAuth\(\)/g) ?? []).length >= 6, "every route is signed in");
  assert.equal((routes.match(/data: \{ value: result\.value \}/g) ?? []).length, 1, "one route returns a value");
  assert.ok(/postEnvReveal[\s\S]*?"Cache-Control": "no-store"/.test(routes));
  const editor = read("extensions/live-demos/server/env.ts");
  assert.ok(/envEditorState[\s\S]*?entries: viewEnvEntries\(secrets\)/.test(editor), "the editor state is the masked view");
  assert.ok(/saveEnvEdits[\s\S]*?liveKeyVendor\(edit\.value\)[\s\S]*?applyEnvEdits/.test(editor), "live keys are refused before anything is written");
});
check("linking a .env is owner UI only, and never reaches into another demo", () => {
  const routes = read("extensions/live-demos/server/env-routes.ts");
  assert.ok(/putDemoEnvLinks[\s\S]*?findEnclosingDemo\(env\.id\)[\s\S]*?enclosing\.id !== demo\.contentId/.test(routes));
  const mcpFiles = walk("lib/domain/mcp").concat(walk("lib/domain/ai/tools"));
  assert.deepEqual(mcpFiles.filter((f) => /linkedEnvIds|env-links/.test(read(f))), [], "no AI or MCP tool writes the links");
});

console.log(`\nenv:secrets:check passed (${passed} checks)`);
