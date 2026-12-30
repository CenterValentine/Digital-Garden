/**
 * CI gate: new accounts start on the look we chose for them, and nobody else's look moves.
 *
 *   pnpm new-account-look:check
 *
 * A person who never chose a look reads `DEFAULT_PALETTE_ID` (Classic). That default
 * must not change when Thinketh becomes the look new people see, or every existing
 * account that never opened the picker is repainted. So new accounts are stamped:
 * `newAccountSettings()` (lib/features/settings/new-account.ts) goes into the `settings`
 * column at creation. This gate pins four things:
 *
 *   1. The stamp is a registered palette and a valid, mergeable settings blob that
 *      leaves every other default alone.
 *   2. The default for everyone else is still Classic. If this fails on purpose, read
 *      "Why" in new-account.ts first: flipping the default is not new-users-only.
 *   3. Every `user.create` / `createMany` / `upsert` in product code passes the stamp.
 *      A new sign-up path that forgets it would silently start people on Classic.
 *   4. The two known creation sites are still where this gate looks. If one moves, the
 *      scan would pass over nothing, so the gate fails until it is pointed at the move.
 *   5. The first paint is right. A browser that has never seen the account has no
 *      cached look, so account creation also sets a short-lived hint cookie and the
 *      pre-hydration script reads it when nothing is cached (lib/features/theme/
 *      starting-look.ts). The script is run here against a stub DOM: the hint is used
 *      with no cache, and a cached choice, even Classic, always beats it. Both
 *      creation routes must set the cookie.
 *
 * Scripts, seeds and tests are exempt: they build throwaway users, not product accounts.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { PALETTE_IDS, DEFAULT_PALETTE_ID } from "../lib/design/palettes";
import { DEFAULT_SETTINGS, userSettingsSchema } from "../lib/features/settings/validation";
import { newAccountSettings, NEW_ACCOUNT_PALETTE_ID } from "../lib/features/settings/new-account";
import { deepMerge } from "../lib/core/deep-merge";
import { THEME_SCRIPT } from "../lib/features/theme/script";
import { STARTING_LOOK_COOKIE } from "../lib/features/theme/starting-look";

const ROOT = process.cwd();
const PRODUCT_DIRS = ["app", "lib", "extensions", "server", "components"];
const SKIP_DIRS = new Set(["node_modules", ".next", "generated", ".git"]);
/** The two places a person can become an account today. Moving one means moving this too. */
const KNOWN_SITES = ["app/api/auth/sign-up/route.ts", "lib/infrastructure/auth/oauth.ts"];
const CREATE_METHODS = new Set(["create", "createMany", "upsert"]);
/** Routes that hand a new account its browser: each must set the first-paint hint. */
const COOKIE_ROUTES = ["app/api/auth/sign-up/route.ts", "app/api/auth/google/callback/route.ts"];

const errors: string[] = [];

// 1 + 2: the stamp and the default, as the app will read them.
if (!PALETTE_IDS.includes(NEW_ACCOUNT_PALETTE_ID)) {
  errors.push(
    `NEW_ACCOUNT_PALETTE_ID "${NEW_ACCOUNT_PALETTE_ID}" is not a registered palette (${PALETTE_IDS.join(", ")}); it would silently resolve to the default.`,
  );
}
const parsed = userSettingsSchema.safeParse(newAccountSettings());
if (!parsed.success) {
  errors.push(`newAccountSettings() does not parse as user settings: ${JSON.stringify(parsed.error.issues.slice(0, 3))}`);
} else {
  const merged = deepMerge(DEFAULT_SETTINGS, parsed.data) as typeof DEFAULT_SETTINGS;
  if (merged.ui?.palette !== NEW_ACCOUNT_PALETTE_ID) {
    errors.push(`the stamp merges to palette "${merged.ui?.palette}", not "${NEW_ACCOUNT_PALETTE_ID}"`);
  }
  const expected = { ...DEFAULT_SETTINGS, ui: { ...DEFAULT_SETTINGS.ui, palette: NEW_ACCOUNT_PALETTE_ID } };
  if (JSON.stringify(merged) !== JSON.stringify(expected)) {
    errors.push("the stamp changes a setting besides ui.palette once merged over the defaults; a new account should start from the defaults plus its look");
  }
}
if (DEFAULT_PALETTE_ID !== "classic") {
  errors.push(
    `DEFAULT_PALETTE_ID is "${DEFAULT_PALETTE_ID}", not "classic". It is what every existing account that never chose a look reads, so changing it repaints all of them. Stamp new accounts with newAccountSettings() instead (see lib/features/settings/new-account.ts).`,
  );
}

/** Creation calls in one source text that do not pass the stamp. Exported shape lets the self-test reuse it. */
export function findUnstampedCreates(file: string, text: string): string[] {
  if (!/\.user\b/.test(text)) return [];
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const target = node.expression.expression;
      const onUser = ts.isPropertyAccessExpression(target) && target.name.text === "user";
      if (onUser && CREATE_METHODS.has(node.expression.name.text)) {
        if (!/\bsettings\s*:\s*newAccountSettings\(\)/.test(node.getText(src))) {
          const { line } = src.getLineAndCharacterOfPosition(node.getStart(src));
          found.push(`${file}:${line + 1}  user.${node.expression.name.text}(...) has no \`settings: newAccountSettings()\``);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(src);
  return found;
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) yield* walk(full);
    else if (/\.(ts|tsx)$/.test(name)) yield full;
  }
}

// Self-test: the scanner must flag a bare create and accept a stamped one, or it proves nothing.
const bare = `await prisma.user.create({ data: { email, role: "guest" } });`;
const stamped = `await prisma.user.create({ data: { email, settings: newAccountSettings() } });`;
const upsertStamped = `await prisma.user.upsert({ where: { email }, update: {}, create: { email, settings: newAccountSettings() } });`;
const unrelated = `await prisma.note.create({ data: { title } });`;
if (findUnstampedCreates("bare.ts", bare).length !== 1) errors.push("self-test: a bare user.create was not flagged");
if (findUnstampedCreates("stamped.ts", stamped).length !== 0) errors.push("self-test: a stamped user.create was flagged");
if (findUnstampedCreates("upsert.ts", upsertStamped).length !== 0) errors.push("self-test: a stamped user.upsert was flagged");
if (findUnstampedCreates("unrelated.ts", unrelated).length !== 0) errors.push("self-test: a non-user create was flagged");

// 3 + 4: every product creation site is stamped, and the known sites are still sites.
let sites = 0;
const seen = new Set<string>();
for (const dir of PRODUCT_DIRS) {
  let root: string;
  try {
    root = join(ROOT, dir);
    statSync(root);
  } catch {
    continue;
  }
  for (const file of walk(root)) {
    const rel = relative(ROOT, file);
    const text = readFileSync(file, "utf8");
    const bad = findUnstampedCreates(rel, text);
    errors.push(...bad);
    const count = (text.match(/\.user\.(create|createMany|upsert)\s*\(/g) ?? []).length;
    if (count) {
      sites += count;
      seen.add(rel);
    }
  }
}
for (const known of KNOWN_SITES) {
  if (!seen.has(known)) {
    errors.push(`${known} no longer creates a user. If sign-up or OAuth moved, update KNOWN_SITES in scripts/validate-new-account-look.ts so the scan still covers it.`);
  }
}

// 5: the first paint. Run the real pre-hydration script against a stub DOM.
function paletteAfterScript(opts: { cache?: string; cookie?: string }): string | null {
  const attrs: Record<string, string> = {};
  const classes = new Set<string>();
  const root = {
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) },
    setAttribute: (k: string, v: string) => void (attrs[k] = v),
    removeAttribute: (k: string) => void delete attrs[k],
  };
  const win = {
    localStorage: { getItem: (k: string) => (k === "notes:settings" ? opts.cache ?? null : null) },
    matchMedia: () => ({ matches: false }),
  };
  const doc = { documentElement: root, cookie: opts.cookie ?? "" };
  new Function("window", "document", THEME_SCRIPT)(win, doc);
  return attrs["data-palette"] ?? null;
}
const hint = `${STARTING_LOOK_COOKIE}=${NEW_ACCOUNT_PALETTE_ID}`;
const cacheOf = (ui: Record<string, string>) => JSON.stringify({ state: { ui }, version: 1 });
const firstPaint: [string, string | null, string | null][] = [
  ["no cache + the hint cookie -> the new look", paletteAfterScript({ cookie: hint }), NEW_ACCOUNT_PALETTE_ID],
  ["no cache + the hint among other cookies -> the new look", paletteAfterScript({ cookie: `a=1; ${hint}; b=2` }), NEW_ACCOUNT_PALETTE_ID],
  ["a cache with no palette + the hint -> the new look", paletteAfterScript({ cache: cacheOf({ theme: "dark" }), cookie: hint }), NEW_ACCOUNT_PALETTE_ID],
  ["a cached Classic beats the hint", paletteAfterScript({ cache: cacheOf({ palette: DEFAULT_PALETTE_ID }), cookie: hint }), null],
  ["a cached Sage beats the hint", paletteAfterScript({ cache: cacheOf({ palette: "thinketh-sage" }), cookie: hint }), "thinketh-sage"],
  ["no cache, no cookie -> the default", paletteAfterScript({}), null],
  ["a hint naming no palette is ignored", paletteAfterScript({ cookie: `${STARTING_LOOK_COOKIE}=not-a-palette` }), null],
];
for (const [label, got, want] of firstPaint) {
  if (got !== want) errors.push(`first paint: ${label}: got ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
}
for (const route of COOKIE_ROUTES) {
  let text = "";
  try {
    text = readFileSync(join(ROOT, route), "utf8");
  } catch {
    errors.push(`${route} is missing; update COOKIE_ROUTES in scripts/validate-new-account-look.ts if it moved.`);
    continue;
  }
  if (!/newAccountLookCookie\(\)/.test(text)) {
    errors.push(`${route} creates an account but does not set the first-paint cookie (newAccountLookCookie()). A new person's first screen would paint Classic and then switch.`);
  }
}

if (errors.length) {
  console.error(`✗ new-account-look: ${errors.length} problem(s)\n`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`✓ new-account-look: ${sites} creation site(s) in ${seen.size} file(s) all stamped "${NEW_ACCOUNT_PALETTE_ID}"; first paint: ${firstPaint.length} script cases; the default for everyone else is still "${DEFAULT_PALETTE_ID}"`);
