/**
 * periodic:race:check: opening a period's note twice at once must not 500
 * (lib/domain/periodic-notes/unique-race.ts, app/api/periodic-notes/resolve).
 *
 * The color census opens /desktop/today in light and dark at the same instant
 * on a fresh database; every run logged one 200 and one 500 from
 * POST /api/periodic-notes/resolve ("Unique constraint failed on the fields:
 * (ownerId, slug)"). The 500 sent that capture to an error page and into
 * Playwright's retry, so the screen it finally recorded differed from run to
 * run (4 vs 5 files in the tree, 8 vs 9 axe findings) and failed a gate that had
 * nothing to do with color. It is a product bug too: two tabs, or the desktop
 * menu-bar item plus the app, hit it on the first open of a day.
 *
 * Three things are pinned: the retry helper's behavior, the race itself (a
 * deterministic in-memory replay of check-then-create), and that the route still
 * wraps its transaction in the helper.
 *
 * Run: pnpm periodic:race:check
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isUniqueViolation, retryOnUniqueRace } from "../lib/domain/periodic-notes/unique-race";

let failures = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) console.log(`  ok  ${name}`);
  else {
    failures += 1;
    console.error(`  FAIL ${name}${detail ? `: ${detail}` : ""}`);
  }
}

/** What Prisma throws on a unique violation (code is all the helper reads). */
function uniqueError(): Error & { code: string } {
  return Object.assign(new Error("Unique constraint failed on the fields: (`ownerId`, `slug`)"), { code: "P2002" });
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error;
  }
}

async function main() {
  console.log("isUniqueViolation");
  check("Prisma P2002 is a unique violation", isUniqueViolation(uniqueError()));
  check("another Prisma code is not", !isUniqueViolation(Object.assign(new Error("x"), { code: "P2025" })));
  check("a plain Error is not", !isUniqueViolation(new Error("Unique constraint failed")));
  check("null / undefined / strings are not", !isUniqueViolation(null) && !isUniqueViolation(undefined) && !isUniqueViolation("P2002"));

  console.log("retryOnUniqueRace");
  let calls = 0;
  const first = await retryOnUniqueRace(async () => {
    calls += 1;
    return "ok";
  });
  check("a clean first attempt runs once", first === "ok" && calls === 1, `calls=${calls}`);

  calls = 0;
  const second = await retryOnUniqueRace(async () => {
    calls += 1;
    if (calls === 1) throw uniqueError();
    return "found-the-winners-note";
  }).catch((error: unknown) => `threw: ${error instanceof Error ? error.message : String(error)}`);
  check("a lost race runs again and returns the second answer", second === "found-the-winners-note" && calls === 2, `got ${String(second)} after ${calls} call(s)`);

  calls = 0;
  const boom = new Error("database is down");
  const rethrown = await rejection(
    retryOnUniqueRace(async () => {
      calls += 1;
      throw boom;
    }),
  );
  check("any other error is rethrown at once, untouched", rethrown === boom && calls === 1, `calls=${calls}`);

  calls = 0;
  const last = uniqueError();
  const gaveUp = await rejection(
    retryOnUniqueRace(async () => {
      calls += 1;
      throw last;
    }, 3),
  );
  check("a duplicate that never resolves gives up after `attempts`", gaveUp === last && calls === 3, `calls=${calls}`);

  console.log("the race, replayed");
  // The route's shape: read the index, (await), insert under a unique slug.
  // Both callers read before either inserts, exactly as the CI log showed.
  async function simulate(useRetry: boolean) {
    const notes = new Map<string, string>(); // slug -> id
    let nextId = 1;
    async function findOrCreate(): Promise<string> {
      const found = notes.get("2026-12-23");
      if (found) return found;
      await Promise.resolve(); // generateUniqueSlug / template work: the window
      await Promise.resolve();
      if (notes.has("2026-12-23")) throw uniqueError(); // the unique (ownerId, slug) index
      const id = `note-${nextId++}`;
      notes.set("2026-12-23", id);
      return id;
    }
    const run = () => (useRetry ? retryOnUniqueRace(findOrCreate) : findOrCreate());
    const results = await Promise.allSettled([run(), run()]);
    return { results, notes };
  }

  const bare = await simulate(false);
  check(
    "WITHOUT the helper one of two simultaneous callers fails (the bug is real)",
    bare.results.filter((r) => r.status === "rejected").length === 1,
    JSON.stringify(bare.results.map((r) => r.status)),
  );

  const fixed = await simulate(true);
  const ids = fixed.results.map((r) => (r.status === "fulfilled" ? r.value : null));
  check("WITH the helper both callers succeed", ids.every(Boolean), JSON.stringify(ids));
  check("...and get the SAME note", new Set(ids).size === 1, JSON.stringify(ids));
  check("...and exactly one note exists", fixed.notes.size === 1, `notes=${fixed.notes.size}`);

  console.log("the seam");
  const route = readFileSync(join(process.cwd(), "app/api/periodic-notes/resolve/route.ts"), "utf8");
  check(
    "the resolve route imports the helper",
    /import \{ retryOnUniqueRace \} from "@\/lib\/domain\/periodic-notes\/unique-race"/.test(route),
  );
  check(
    "the resolve route wraps its transaction in the helper",
    /retryOnUniqueRace\(\(\) =>\s*prisma\.\$transaction\(/.test(route),
  );

  if (failures > 0) {
    console.error(`\n✗ periodic:race:check: ${failures} failure(s)`);
    process.exit(1);
  }
  console.log("\n✓ periodic:race:check");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
