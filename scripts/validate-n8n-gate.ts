/**
 * `pnpm n8n:gate:check` — pins the n8n gate rules that must never silently drift.
 * No database, no network. Plan: docs/notes-feature/work-tracking/N8N-FOR-USERS-PLAN.md
 *
 * 1. Host derivation follows the page's own garden domain (both domains work).
 * 2. `User.role` is written in exactly one place: the owner-only role route.
 *    Everything the gate trusts ("member and above") comes from that column, so
 *    a second writer would be a way to mint members.
 * 3. Garden-held n8n secrets round-trip, are bound to their user, refuse tampering
 *    and rotate through the keyring.
 * 4. Entry tickets: signed for one n8n origin, short-lived, unique, carrying a
 *    credential only the Worker's key opens; `next` can't leave n8n.
 * 5. The gate Worker's rules (workers/n8n-gate/src/policy.ts): same domains as
 *    the garden, path policy, people filter, gate cookie, ticket claim checks.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "typescript";

import {
  GARDEN_APEXES,
  gardenApexOf,
  gardenOriginForN8nHost,
  isN8nHost,
  n8nHostForGardenHost,
  n8nOriginForGardenHost,
} from "../extensions/workflows/server/n8n-access/hosts";
import {
  generateN8nPassword,
  needsReseal,
  openN8nSecrets,
  sealN8nSecrets,
} from "../extensions/workflows/server/n8n-access/secrets";
import {
  issueN8nTicket,
  n8nTicketPublicJwks,
  safeN8nNext,
  TICKET_ISSUER,
} from "../extensions/workflows/server/n8n-access/ticket";
import * as worker from "../workers/n8n-gate/src/policy";
import { compactDecrypt, compactVerify, decodeProtectedHeader, exportJWK, generateKeyPair, importJWK } from "jose";

let failures = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) {
    console.log(`  ok   ${name}`);
  } else {
    failures += 1;
    console.error(`  FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

// ── 1. Hosts ────────────────────────────────────────────────────────────────
console.log("hosts");
check("both apexes are listed", GARDEN_APEXES.length === 2 &&
  GARDEN_APEXES.includes("thinketh.is") && GARDEN_APEXES.includes("davidvalentine.org"));
check("thinketh.is -> n8n.thinketh.is", n8nHostForGardenHost("thinketh.is") === "n8n.thinketh.is");
check("davidvalentine.org -> n8n.davidvalentine.org",
  n8nHostForGardenHost("davidvalentine.org") === "n8n.davidvalentine.org");
check("a subdomain keeps its own apex",
  n8nOriginForGardenHost("app.thinketh.is:443") === "https://n8n.thinketh.is");
check("localhost has no n8n frame host", n8nHostForGardenHost("localhost:3015") === null);
check("look-alike domains are refused", gardenApexOf("evilthinketh.is") === null &&
  gardenApexOf("thinketh.is.evil.com") === null);
check("only exactly n8n.<apex> is an n8n host",
  isN8nHost("n8n.thinketh.is") && isN8nHost("N8N.davidvalentine.org.") &&
  !isN8nHost("x.n8n.thinketh.is") && !isN8nHost("n8n.evil.com"));
check("the bounce stays on the same domain",
  gardenOriginForN8nHost("n8n.thinketh.is") === "https://thinketh.is" &&
  gardenOriginForN8nHost("n8n.davidvalentine.org") === "https://davidvalentine.org");

// ── 2. User.role writers ────────────────────────────────────────────────────
console.log("role writers");
const ROOT = join(__dirname, "..");
const SCAN_DIRS = ["app", "lib", "extensions", "server", "components"];
const ALLOWED_ROLE_WRITER = ["app", "api", "admin", "users", "[id]", "role", "route.ts"].join(sep);
const WRITE_METHODS = new Set(["update", "updateMany", "upsert", "create", "createMany"]);

function walk(dir: string, out: string[]) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts")) out.push(full);
  }
}

/** Findings for one source text; exported shape lets the mutation test reuse it. */
export function findRoleWrites(file: string, text: string): string[] {
  if (!/\.user\b/.test(text)) return [];
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const target = node.expression.expression;
      const onUser =
        WRITE_METHODS.has(method) &&
        ts.isPropertyAccessExpression(target) &&
        target.name.text === "user";
      const arg = node.arguments[0];
      if (onUser && arg && ts.isObjectLiteralExpression(arg)) {
        for (const prop of arg.properties) {
          const isDataLike =
            ts.isPropertyAssignment(prop) &&
            ts.isIdentifier(prop.name) &&
            (prop.name.text === "data" || prop.name.text === "create" || prop.name.text === "update");
          if (!isDataLike || !ts.isObjectLiteralExpression(prop.initializer)) continue;
          for (const field of prop.initializer.properties) {
            const name =
              ts.isPropertyAssignment(field) || ts.isShorthandPropertyAssignment(field)
                ? field.name.getText(src)
                : null;
            if (name === "role") {
              const isGuestLiteral =
                ts.isPropertyAssignment(field) &&
                ts.isStringLiteral(field.initializer) &&
                field.initializer.text === "guest";
              if (!isGuestLiteral) {
                const { line } = src.getLineAndCharacterOfPosition(field.getStart(src));
                found.push(`${file}:${line + 1} writes User.role`);
              }
            }
            if (ts.isSpreadAssignment(field)) {
              const { line } = src.getLineAndCharacterOfPosition(field.getStart(src));
              found.push(`${file}:${line + 1} spreads unknown fields into a User write (could carry role)`);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(src);
  return found;
}

const files: string[] = [];
for (const d of SCAN_DIRS) {
  try { walk(join(ROOT, d), files); } catch { /* directory absent */ }
}
const violations: string[] = [];
for (const file of files) {
  const rel = relative(ROOT, file);
  if (rel === ALLOWED_ROLE_WRITER) continue;
  violations.push(...findRoleWrites(rel, readFileSync(file, "utf8")));
}
check(`only the owner role route writes User.role (${files.length} files scanned)`,
  violations.length === 0, violations.join("; "));

// Mutation checks: the detector must catch the shapes it exists for.
check("detector catches a direct role write",
  findRoleWrites("x.ts", `await prisma.user.update({ where: { id }, data: { role: "member" } });`).length === 1);
check("detector catches a role copied from input",
  findRoleWrites("x.ts", `await tx.user.create({ data: { email, role: input.role } });`).length === 1);
check("detector catches a spread that could carry role",
  findRoleWrites("x.ts", `await prisma.user.update({ where: { id }, data: { ...body } });`).length === 1);
check("detector allows the guest default on sign-up",
  findRoleWrites("x.ts", `await prisma.user.create({ data: { email, role: "guest" } });`).length === 0);
check("detector ignores other tables",
  findRoleWrites("x.ts", `await prisma.accountUser.update({ data: { role: "x" } }); const user = 1;`).length === 0);

// ── 3. Garden-held n8n secrets ───────────────────────────────────────────────
{
  const k1 = "11".repeat(32);
  const k2 = "22".repeat(32);
  const throws = (fn: () => unknown) => { try { fn(); return false; } catch { return true; } };
  const saved = process.env.N8N_SECRETS_KEYS;
  process.env.N8N_SECRETS_KEYS = `v1:${k1}`;
  const secrets = { password: generateN8nPassword(), apiKey: "n8n_api_example" };
  const a = sealN8nSecrets("user-a", secrets);
  const b = sealN8nSecrets("user-a", secrets);
  check("secrets round-trip", JSON.stringify(openN8nSecrets("user-a", a.sealed)) === JSON.stringify(secrets));
  check("each seal uses a fresh nonce", a.sealed !== b.sealed && a.keyId === "v1");
  check("secrets are bound to their user", throws(() => openN8nSecrets("user-b", a.sealed)));
  const parts = a.sealed.split(".");
  const flipped = parts[3].startsWith("A") ? "B" + parts[3].slice(1) : "A" + parts[3].slice(1);
  check("a tampered ciphertext is refused", throws(() => openN8nSecrets("user-a", [parts[0], parts[1], parts[2], flipped].join("."))));
  process.env.N8N_SECRETS_KEYS = `v2:${k2},v1:${k1}`;
  check("an old key still decrypts after rotation", openN8nSecrets("user-a", a.sealed).apiKey === secrets.apiKey);
  check("a value under an old key needs resealing", needsReseal(a.sealed) && sealN8nSecrets("user-a", secrets).keyId === "v2");
  process.env.N8N_SECRETS_KEYS = `v2:${k2}`;
  check("a dropped key no longer decrypts", throws(() => openN8nSecrets("user-a", a.sealed)));
  process.env.N8N_SECRETS_KEYS = `v1:${"ab".repeat(16)}`;
  check("a short key is rejected", throws(() => sealN8nSecrets("user-a", secrets)));
  const pw = generateN8nPassword();
  check("generated passwords meet n8n's rules", pw.length >= 8 && pw.length <= 64 && /[0-9]/.test(pw) && /[A-Z]/.test(pw));
  if (saved === undefined) delete process.env.N8N_SECRETS_KEYS; else process.env.N8N_SECRETS_KEYS = saved;
}

// ── 4. Entry tickets ─────────────────────────────────────────────────────────
async function ticketChecks() {
  const sign = await generateKeyPair("ES256", { extractable: true });
  const enc = await generateKeyPair("ECDH-ES", { crv: "P-256", extractable: true });
  process.env.N8N_TICKET_SIGNING_KEY = JSON.stringify(await exportJWK(sign.privateKey));
  process.env.N8N_TICKET_KID = "test-1";
  process.env.N8N_WORKER_ENC_PUBLIC_KEY = JSON.stringify(await exportJWK(enc.publicKey));
  const rejects = async (fn: () => Promise<unknown>) => { try { await fn(); return false; } catch { return true; } };

  const base = { userId: "u1", role: "member", n8nOrigin: "https://n8n.thinketh.is", next: "/workflow/abc" };
  const t1 = await issueN8nTicket({ ...base, cred: { email: "m@example.com", password: "Pw1secret" } });
  const t2 = await issueN8nTicket(base);
  const { payload } = await compactVerify(t1, await importJWK(n8nTicketPublicJwks().keys[0], "ES256"));
  const claims = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
  const life = Number(claims.exp) - Number(claims.iat);
  check("a ticket verifies with the published public key", claims.iss === TICKET_ISSUER && claims.sub === "u1");
  check("a ticket names one n8n origin and lives 60 s", claims.aud === "https://n8n.thinketh.is" && life === 60);
  check("the header names the key id and type", decodeProtectedHeader(t1).kid === "test-1" && decodeProtectedHeader(t1).typ === "dg-n8n-ticket+jwt");
  const t2claims = JSON.parse(Buffer.from(t2.split(".")[1], "base64url").toString()) as Record<string, unknown>;
  check("each ticket has its own jti", typeof claims.jti === "string" && claims.jti !== t2claims.jti);
  check("the password is not readable in the ticket", !t1.includes("Pw1secret") && !Buffer.from(t1.split(".")[1], "base64url").toString().includes("Pw1secret"));
  const opened = await compactDecrypt(String(claims.cred), enc.privateKey);
  check("only the Worker key opens the credential", JSON.parse(new TextDecoder().decode(opened.plaintext)).password === "Pw1secret");
  const other = await generateKeyPair("ECDH-ES", { crv: "P-256" });
  check("another key cannot open the credential", await rejects(() => compactDecrypt(String(claims.cred), other.privateKey)));
  check("an owner ticket carries no credential", t2claims.cred === undefined);
  check("a ticket for a non-n8n origin is refused", await rejects(() => issueN8nTicket({ ...base, n8nOrigin: "https://evil.example" })));
  check("a ticket for plain http is refused", await rejects(() => issueN8nTicket({ ...base, n8nOrigin: "http://n8n.thinketh.is" })));
  check("a ticket for the other domain names that domain", (JSON.parse(Buffer.from((await issueN8nTicket({ ...base, n8nOrigin: "https://n8n.davidvalentine.org" })).split(".")[1], "base64url").toString()) as { aud: string }).aud === "https://n8n.davidvalentine.org");
  check("next refuses other hosts and gate paths",
    safeN8nNext("//evil.example") === "/home/workflows" && safeN8nNext("https://evil.example") === "/home/workflows" &&
    safeN8nNext("/\\evil") === "/home/workflows" && safeN8nNext("/__dg/enter") === "/home/workflows" &&
    safeN8nNext("/workflow/1") === "/workflow/1");
  check("the JWKS never includes the private key", !("d" in n8nTicketPublicJwks().keys[0]));
}

// ── 5. Gate Worker rules ────────────────────────────────────────────────────
async function workerChecks() {
  check("the Worker serves exactly the garden's domains",
    JSON.stringify([...worker.GARDEN_APEXES]) === JSON.stringify([...GARDEN_APEXES]));
  const c = worker.classifyPath;
  check("webhooks, forms and OAuth returns are public",
    ["/webhook/x", "/webhook-waiting/x", "/form/x", "/rest/oauth2-credential/callback"].every((p) => c(p).access === "public"));
  check("the public API is garden-only", c("/api/v1/workflows").access === "garden" && c("/api/v1").access === "garden");
  check("invites are garden-only", c("/rest/invitations/abc/accept").access === "garden");
  check("keys, password, 2FA and resets are owner-only in a browser",
    ["/rest/api-keys", "/rest/api-keys/scopes", "/rest/me/password", "/rest/mfa/enable", "/rest/forgot-password", "/rest/change-password"]
      .every((p) => c(p).access === "gated" && c(p).ownerOnly === true));
  check("members can read but not change their n8n profile", c("/rest/me").ownerOnlyWrites === true && !c("/rest/me").ownerOnly);
  check("the editor and its API need the gate", c("/").access === "gated" && c("/rest/workflows").access === "gated" && c("/rest/push").access === "gated");
  check("double slashes can't sneak past the policy", c("//api/v1/workflows").access === "garden" && c("/webhook//x").access === "public" && c("//rest/api-keys").ownerOnly === true);
  check("look-alike hosts are not served", worker.apexOfN8nHost("n8n.thinketh.is.evil.com") === null && worker.apexOfN8nHost("N8N.Thinketh.is") === "thinketh.is");
  check("frame-ancestors lists both domains and replaces n8n's",
    worker.withFrameAncestors("default-src 'self'; frame-ancestors 'none'") ===
      "default-src 'self'; frame-ancestors https://thinketh.is https://*.thinketh.is https://davidvalentine.org https://*.davidvalentine.org");

  const me = "me@example.com";
  const users = { data: { count: 3, items: [{ email: "owner@example.com" }, { email: "ME@example.com" }, { email: "other@example.com" }] } };
  const fu = worker.filterPeopleResponse("/rest/users", users, me) as { data: { count: number; items: { email: string }[] } };
  check("a member sees only themselves in the user list", fu.data.items.length === 1 && fu.data.count === 1 && fu.data.items[0].email === "ME@example.com");
  const projects = { data: [
    { type: "personal", name: "Owner Person <owner@example.com>" },
    { type: "personal", name: "Me Garden <me@example.com>" },
    { type: "personal", name: "Other Garden <other@example.com>" },
  ] };
  const fp = worker.filterPeopleResponse("/rest/projects", projects, me) as { data: { name: string }[] };
  check("a member sees only their own project", fp.data.length === 1 && fp.data[0].name.includes(me));
  const fc = worker.filterPeopleResponse("/rest/projects/count", { data: { personal: 3, team: 0 } }, me) as { data: { personal: number } };
  check("the project count hides other members", fc.data.personal === 1);
  check("other paths are not rewritten", worker.filterPeopleResponse("/rest/workflows", users, me) === null);

  const secret = "s".repeat(32);
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: "u1", role: "member", em: me, exp: now + 60 };
  const signed = await worker.signGateCookie(claims, secret);
  check("a gate cookie verifies", (await worker.verifyGateCookie(signed, secret))?.sub === "u1");
  check("a gate cookie under another secret fails", (await worker.verifyGateCookie(signed, "t".repeat(32))) === null);
  const [body, mac] = signed.split(".");
  const forged = Buffer.from(JSON.stringify({ ...claims, role: "owner" })).toString("base64url");
  check("a gate cookie with an edited role fails", (await worker.verifyGateCookie(`${forged}.${mac}`, secret)) === null && body !== forged);
  check("an expired gate cookie fails", (await worker.verifyGateCookie(await worker.signGateCookie({ ...claims, exp: now - 1 }, secret), secret)) === null);
  check("our cookies never reach n8n",
    worker.stripGateCookies(`a=1; ${worker.GATE_COOKIE}=x; n8n-auth=y; ${worker.REENTER_COOKIE}=1`) === "a=1; n8n-auth=y");

  const t = { iss: "thinketh-garden", sub: "u1", aud: "https://n8n.thinketh.is", iat: now, exp: now + 60, jti: "0123456789abcdef0", role: "member", next: "/", cred: "x" };
  const tp = worker.ticketProblem;
  check("a valid ticket passes the claim checks", tp(t, "https://n8n.thinketh.is", now) === null);
  check("a ticket for the other domain is refused here", tp(t, "https://n8n.davidvalentine.org", now) === "audience");
  check("an expired ticket is refused", tp(t, t.aud, now + 120) === "expired");
  check("a guest ticket is refused", tp({ ...t, role: "guest" }, t.aud, now) === "role");
  check("a member ticket without a credential is refused", tp({ ...t, cred: undefined }, t.aud, now) === "credential");
  check("a long-lived ticket is refused", tp({ ...t, exp: now + 3600 }, t.aud, now) === "lifetime");
  check("the Worker's next matches the garden's", ["//x", "/__dg/enter", "/workflow/1", "https://x"].every((n) => worker.safeNext(n) === safeN8nNext(n)));
  check("browser ids are validated", worker.validBrowserId("abcd-1234-efgh") && !worker.validBrowserId("<script>") && !worker.validBrowserId(""));
  check("the garden header compare is exact", worker.safeEqual("abc", "abc") && !worker.safeEqual("abc", "abd") && !worker.safeEqual("abc", "ab") && !worker.safeEqual(null, "abc"));
}

void ticketChecks()
  .then(workerChecks)
  .catch((error) => check("ticket checks ran", false, String(error)))
  .then(() => {
    if (failures > 0) {
      console.error(`\n${failures} check(s) failed.`);
      process.exit(1);
    }
    console.log("\nn8n gate checks passed.");
  });
