/**
 * native-shell contract gate (DESKTOP-APP-PLAN D4).
 *
 * The web → native message union is duplicated on purpose: desktop/ is an
 * isolated package outside the web build, so it can't import from lib/. Copies
 * drift silently. A message the web sends that the shell doesn't parse is
 * dropped by `parseWebToNativeMessage` with no error anywhere, and a capability
 * the web checks for that the shell never advertises just hides a button forever.
 *
 * Checked:
 *   1. The `web:*` message types in lib/native-shell/client.ts and
 *      desktop/src/shared/messages.ts are the same set.
 *   2. Every desktop message type has a parser case (`case "web:…"`).
 *   3. Every capability the web asks for (`nativeShellHas("…")` anywhere under
 *      app/, components/, lib/) is in DESKTOP_CAPABILITIES.
 *   4. Every `native:*` message the web reads (its `NativeToWebMessage`) is one the
 *      shell declares. The web copy may be a subset ("the parts the web reads");
 *      a type the shell never sends would leave its handler dead forever.
 *
 * Run: pnpm native-shell:contract:check
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Repo root to check. Overridable so the gate can be mutation-tested on a copy. */
const ROOT = process.env.NATIVE_SHELL_CONTRACT_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}

/** `type: "<prefix>:…"` literals inside the named union declaration. */
function unionMessageTypes(source: string, file: string, unionName: string, prefix: "web" | "native"): Set<string> {
  const start = source.indexOf(`export type ${unionName}`);
  check(start >= 0, `${file}: declares ${unionName}`);
  // The union ends at the blank line after it. NOT at the first ";": members
  // contain semicolons ({ type: "web:open-external-url"; url: string }), and
  // stopping there silently compared only the first member.
  const blank = source.indexOf("\n\n", start);
  const union = source.slice(start, blank === -1 ? undefined : blank);
  const pattern = new RegExp(`type:\\s*"(${prefix}:[a-z-]+)"`, "g");
  return new Set([...union.matchAll(pattern)].map((m) => m[1]!));
}

const webMessageTypes = (source: string, file: string) =>
  unionMessageTypes(source, file, "WebToNativeMessage", "web");

const webFile = "lib/native-shell/client.ts";
const desktopFile = "desktop/src/shared/messages.ts";
const webSource = read(webFile);
const desktopSource = read(desktopFile);

// 1. Same message set on both sides.
const web = webMessageTypes(webSource, webFile);
const desktop = webMessageTypes(desktopSource, desktopFile);
for (const type of web) check(desktop.has(type), `"${type}" is in ${webFile} but not ${desktopFile}`);
for (const type of desktop) check(web.has(type), `"${type}" is in ${desktopFile} but not ${webFile}`);
// Floor: today's contract has 3 messages. A parse that finds fewer means the
// extraction broke, which would make every comparison above vacuous.
check(web.size >= 3 && desktop.size >= 3, `found all web:* message types (web ${web.size}, desktop ${desktop.size})`);

// 2. The shell parses every message it declares.
const parsed = new Set([...desktopSource.matchAll(/case\s+"(web:[a-z-]+)"/g)].map((m) => m[1]!));
for (const type of desktop) check(parsed.has(type), `${desktopFile}: no parser case for "${type}" (it would be dropped)`);

// 3. Every capability the web checks for is advertised.
const capsBlock = /DESKTOP_CAPABILITIES[^=]*=\s*\[([\s\S]*?)\]/.exec(desktopSource)?.[1] ?? "";
const advertised = new Set([...capsBlock.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]!));
check(advertised.size > 0, `${desktopFile}: found DESKTOP_CAPABILITIES`);

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(join(ROOT, dir))) return out;
  for (const name of readdirSync(join(ROOT, dir))) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const rel = join(dir, name);
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(rel);
  }
  return out;
}
for (const file of ["app", "components", "lib"].flatMap((d) => walk(d))) {
  for (const m of read(file).matchAll(/nativeShellHas\(\s*"([a-z-]+)"\s*\)/g)) {
    check(advertised.has(m[1]!), `${file} checks capability "${m[1]}", which the desktop shell never advertises`);
  }
}

// 4. Every native:* message the web reads is one the shell declares.
const webReads = unionMessageTypes(webSource, webFile, "NativeToWebMessage", "native");
const shellSends = unionMessageTypes(desktopSource, desktopFile, "NativeToWebMessage", "native");
for (const type of webReads) check(shellSends.has(type), `"${type}" is read by ${webFile} but ${desktopFile} never declares it`);
check(webReads.size >= 4 && shellSends.size >= 4, `found the native:* message types (web ${webReads.size}, desktop ${shellSends.size})`);

if (failures > 0) {
  console.error(`\nnative-shell:contract:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  `native-shell:contract:check — ${web.size} web:* and ${webReads.size} native:* message types and ${advertised.size} capabilities agree`
);
