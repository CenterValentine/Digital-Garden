/**
 * `pnpm n8n:gate:check` — pins the n8n gate rules that must never silently drift.
 * No database, no network. Plan: docs/notes-feature/work-tracking/N8N-FOR-USERS-PLAN.md
 *
 * 1. Host derivation follows the page's own garden domain (both domains work).
 * 2. `User.role` is written in exactly one place: the owner-only role route.
 *    Everything the gate trusts ("member and above") comes from that column, so
 *    a second writer would be a way to mint members.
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

if (failures > 0) {
  console.error(`\n${failures} check(s) failed.`);
  process.exit(1);
}
console.log("\nn8n gate checks passed.");
