/**
 * Color census coverage gate.
 *
 * Invariant: **every page route is either measured by the color census or
 * listed as not yet covered, with a reason.** A page nobody measures is where
 * contrast bugs used to hide: earlier gates scanned two folders or one CSS
 * prefix, and the bugs were elsewhere.
 *
 * Fails when:
 *   - a page.tsx route is in neither tests/e2e/census/states.ts nor
 *     tests/e2e/census/uncovered.ts;
 *   - an uncovered entry is stale (route deleted, or now covered), so the
 *     list can only shrink honestly;
 *   - a state points at a route that has no page.tsx.
 *
 * Run: pnpm census:coverage:check
 */
import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { CENSUS_STATES } from "../tests/e2e/census/states";
import { IGNORED_ROUTE_PREFIXES, UNCOVERED_ROUTES } from "../tests/e2e/census/uncovered";

const APP = join(process.cwd(), "app");

function pageRoutes(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".") || / 2$/.test(entry)) continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) pageRoutes(p, out);
    else if (entry === "page.tsx" || entry === "page.ts") {
      out.push(relative(APP, dir).split(sep).join("/"));
    }
  }
  return out;
}

const routes = new Set(
  pageRoutes(APP).filter((r) => !IGNORED_ROUTE_PREFIXES.some((p) => r.startsWith(p))),
);
const covered = new Set(CENSUS_STATES.map((s) => s.route));
const errors: string[] = [];

for (const r of [...routes].sort()) {
  if (!covered.has(r) && !(r in UNCOVERED_ROUTES)) {
    errors.push(
      `app/${r}/page.tsx is not measured by the color census. Add a state in ` +
        `tests/e2e/census/states.ts (then pnpm census:update), or list it in ` +
        `tests/e2e/census/uncovered.ts with the reason it can't be measured yet.`,
    );
  }
}
for (const r of Object.keys(UNCOVERED_ROUTES).sort()) {
  if (!routes.has(r)) errors.push(`uncovered.ts lists "${r}", but app/${r}/page.tsx doesn't exist. Remove the entry.`);
  else if (covered.has(r)) errors.push(`uncovered.ts lists "${r}", but the census now covers it. Remove the entry.`);
}
for (const r of [...covered].sort()) {
  if (!routes.has(r)) errors.push(`states.ts measures "${r}", but app/${r}/page.tsx doesn't exist.`);
}
const names = CENSUS_STATES.map((s) => s.name);
for (const dup of names.filter((n, i) => names.indexOf(n) !== i)) {
  errors.push(`states.ts has two states named "${dup}". Names key the baseline and must be unique.`);
}

if (errors.length) {
  console.error(`✗ census coverage: ${errors.length} problem(s)\n`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(
  `✓ census coverage: ${covered.size} of ${routes.size} page routes measured ` +
    `(${CENSUS_STATES.length} states), ${Object.keys(UNCOVERED_ROUTES).length} listed as not yet covered`,
);
