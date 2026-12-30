/**
 * Color census judge: merges the spec's part files and compares them with a
 * baseline under the rules of the PR type. THEMES-PLAN.md → "Regression
 * process: the color census".
 *
 *   --expect=identical  infrastructure PR: nothing may change at all
 *   --expect=raise      value correction: changes only toward more contrast
 *   --expect=migrate    (default) region migration: every changed or new
 *                       pair must pass the floor
 *   --expect=audit      one run under another look (CENSUS_PALETTE=<id>), judged
 *                       on its own: no baseline decides it. Classic's baseline is
 *                       read only to tell the look's own failures (must fix) from
 *                       debt Classic already has (listed, not worse = allowed).
 *                       Never writes or checks a baseline.
 *
 * Ratchets in every mode:
 *   - a known failure may stay, but may not get worse;
 *   - axe violation counts per state may not go up;
 *   - a state that failed to capture fails the run.
 *
 * Which baseline: `--base=<dir>` (default tests/e2e/census/baseline). CI
 * passes MAIN's baseline here, never the PR's own copy, so a PR can't hide a
 * regression by regenerating the baseline. `--check-fresh` additionally
 * requires the committed baseline to equal this run (so it never goes stale).
 *
 *   --update            write this run as the committed baseline (refuses if
 *                       any state failed to capture)
 *
 * Writes test-results/census/{light,dark}.json and report.md.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CENSUS_STATES } from "../tests/e2e/census/states";
import {
  CENSUS_BASELINE_DIR,
  CENSUS_FORMAT,
  CENSUS_OUTPUT_DIR,
  FIXTURE_VERSION,
  censusPalette,
  keepUnchanged,
  notWorse,
  sameCensus,
  sameLook,
  statusOf,
  type CensusEntry,
  type CensusFile,
  type CensusState,
} from "../tests/e2e/census/shared";

type Expect = "identical" | "raise" | "migrate" | "audit";
const MODES = ["light", "dark"] as const;

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");

const expectMode = (opt("expect") ?? process.env.CENSUS_EXPECT ?? "migrate") as Expect;
if (!["identical", "raise", "migrate", "audit"].includes(expectMode)) {
  console.error(`unknown --expect=${expectMode} (identical | raise | migrate | audit)`);
  process.exit(2);
}
const auditing = expectMode === "audit";
// A run under another look measured different colors than the baseline holds, so
// comparing it with that baseline (or writing it as one) would be meaningless.
const palette = censusPalette();
if (palette && !auditing) {
  console.error(`CENSUS_PALETTE=${palette}: this run has no baseline to compare with. Judge it with --expect=audit.`);
  process.exit(2);
}
if (auditing && (flag("update") || flag("check-fresh"))) {
  console.error("--expect=audit judges a run on its own: it never writes a baseline and has none to check.");
  process.exit(2);
}
const baseDir = opt("base") ?? CENSUS_BASELINE_DIR;
const baseRef = opt("base-ref") ?? "origin/main";

// ── Merge the parts into one file per mode ─────────────────────────────────
function sortKeys<T>(obj: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.keys(obj).sort().map((k) => [k, obj[k]]));
}

function mergeParts(mode: (typeof MODES)[number]): CensusFile {
  const dir = join(CENSUS_OUTPUT_DIR, "parts", mode);
  const states: Record<string, CensusState> = {};
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".json")) continue;
      const part = JSON.parse(readFileSync(join(dir, f), "utf8")) as CensusState & { name: string };
      const { name, ...rest } = part;
      states[name] = {
        ...(rest.error ? { error: rest.error } : {}),
        axe: sortKeys(rest.axe ?? {}),
        entries: sortKeys(rest.entries ?? {}),
      };
    }
  }
  // A state that never produced a part (crashed worker) is a capture failure.
  for (const def of CENSUS_STATES) {
    if (!states[def.name]) states[def.name] = { error: "no part file: the state was not recorded", axe: {}, entries: {} };
  }
  return { format: CENSUS_FORMAT, fixtureVersion: FIXTURE_VERSION, mode, states: sortKeys(states) };
}

const current = Object.fromEntries(MODES.map((m) => [m, mergeParts(m)])) as Record<(typeof MODES)[number], CensusFile>;
mkdirSync(CENSUS_OUTPUT_DIR, { recursive: true });
for (const m of MODES) writeFileSync(join(CENSUS_OUTPUT_DIR, `${m}.json`), JSON.stringify(current[m], null, 1) + "\n");

const captureErrors = MODES.flatMap((m) =>
  Object.entries(current[m].states)
    .filter(([, s]) => s.error)
    .map(([name, s]) => `${m} · ${name}: ${s.error}`),
);

if (flag("update")) {
  if (captureErrors.length) {
    console.error(`✗ refusing to write a baseline with ${captureErrors.length} failed capture(s):`);
    for (const e of captureErrors) console.error(`  - ${e}`);
    process.exit(1);
  }
  mkdirSync(CENSUS_BASELINE_DIR, { recursive: true });
  for (const m of MODES) {
    const path = join(CENSUS_BASELINE_DIR, `${m}.json`);
    const prev = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as CensusFile) : null;
    const same = prev && prev.format === CENSUS_FORMAT && prev.fixtureVersion === FIXTURE_VERSION ? prev : null;
    writeFileSync(path, JSON.stringify(keepUnchanged(current[m], same), null, 1) + "\n");
  }
  console.log(`✓ baseline written to ${CENSUS_BASELINE_DIR}`);
  process.exit(0);
}

// ── Judge ──────────────────────────────────────────────────────────────────
interface Problem {
  mode: string;
  state: string;
  key: string;
  kind: string;
  before?: CensusEntry;
  after?: CensusEntry;
  note?: string;
}
const problems: Problem[] = [];
const notes: Problem[] = [];

/** Did this page route exist on the base ref? (New coverage of an old page may carry known debt.) */
const routeExistedCache = new Map<string, boolean>();
function routeExistedOnBase(route: string): boolean {
  if (routeExistedCache.has(route)) return routeExistedCache.get(route)!;
  let existed = false;
  for (const file of ["page.tsx", "page.ts"]) {
    try {
      execFileSync("git", ["cat-file", "-e", `${baseRef}:app/${route}/${file}`], { stdio: "ignore" });
      existed = true;
      break;
    } catch {
      /* not on base */
    }
  }
  routeExistedCache.set(route, existed);
  return existed;
}
const routeOf = new Map(CENSUS_STATES.map((s) => [s.name, s.route]));
const classicOnly = new Map(CENSUS_STATES.filter((s) => s.classicOnly).map((s) => [s.name, s.classicOnly as string]));

// ── Audit: one look, judged on its own ─────────────────────────────────────
//   problem = unreadable here but readable in Classic, or unreadable in both and
//             worse here: the look's own doing, so it blocks the look
//   note    = unreadable in both and not worse here: existing Classic debt
if (auditing) {
  for (const m of MODES) {
    const basePath = join(baseDir, `${m}.json`);
    const classic = existsSync(basePath) ? (JSON.parse(readFileSync(basePath, "utf8")) as CensusFile) : null;
    if (!classic) {
      problems.push({ mode: m, state: "*", key: "*", kind: "no baseline", note: `${basePath} is missing: an audit needs Classic's baseline to tell the look's own failures from old debt` });
    }
    for (const [name, c] of Object.entries(current[m].states)) {
      if (classicOnly.has(name)) {
        notes.push({ mode: m, state: name, key: "*", kind: "not judged in an audit", note: classicOnly.get(name) });
        continue;
      }
      if (c.error) {
        problems.push({ mode: m, state: name, key: "*", kind: "capture failed", note: c.error });
        continue;
      }
      for (const [key, after] of Object.entries(c.entries)) {
        const st = statusOf(after);
        if (st === "unmeasurable") {
          notes.push({ mode: m, state: name, key, kind: "unmeasurable", after });
          continue;
        }
        if (st !== "fail") continue;
        const before = classic?.states[name]?.entries[key];
        const classicFails = !!before && statusOf(before) === "fail";
        // The same colors are the same text: a ratio that differs in the second decimal
        // is the sampled background's rounding, not the look making it worse.
        if (classicFails && (sameLook(before!, after) || notWorse(before!, after))) {
          notes.push({ mode: m, state: name, key, kind: "fails in Classic too, not worse", before, after });
        } else {
          problems.push({ mode: m, state: name, key, kind: classicFails ? "fails, worse than Classic" : "fails here, passes in Classic", before, after });
        }
      }
    }
  }
}

// The baseline comparison below is for the other modes; an audit has no baseline.
const judged: readonly (typeof MODES)[number][] = auditing ? [] : MODES;
for (const m of judged) {
  const basePath = join(baseDir, `${m}.json`);
  if (!existsSync(basePath)) {
    problems.push({ mode: m, state: "*", key: "*", kind: "no baseline", note: `${basePath} is missing; run pnpm census:update` });
    continue;
  }
  const base = JSON.parse(readFileSync(basePath, "utf8")) as CensusFile;
  if (base.format !== CENSUS_FORMAT || base.fixtureVersion !== FIXTURE_VERSION) {
    problems.push({
      mode: m,
      state: "*",
      key: "*",
      kind: "version mismatch",
      note: `baseline is format ${base.format} / fixture ${base.fixtureVersion}, this run is ${CENSUS_FORMAT} / ${FIXTURE_VERSION}. A format or fixture change must land in its own PR with a regenerated baseline.`,
    });
    continue;
  }
  const cur = current[m];
  const stateNames = new Set([...Object.keys(base.states), ...Object.keys(cur.states)]);
  for (const name of [...stateNames].sort()) {
    const b = base.states[name];
    const c = cur.states[name];
    if (c?.error) {
      problems.push({ mode: m, state: name, key: "*", kind: "capture failed", note: c.error });
      continue;
    }
    if (!c) {
      problems.push({ mode: m, state: name, key: "*", kind: "state removed", note: "in the baseline but no longer measured" });
      continue;
    }
    if (!b) {
      // A new state. New coverage of a page that already existed may carry
      // known debt (it gets added to the baseline); a brand-new page may not.
      const route = routeOf.get(name);
      const oldPage = route ? routeExistedOnBase(route) : false;
      if (expectMode === "identical") {
        problems.push({ mode: m, state: name, key: "*", kind: "state added", note: "an infrastructure PR may not add states" });
        continue;
      }
      for (const [key, e] of Object.entries(c.entries)) {
        const st = statusOf(e);
        if (st === "fail") {
          (oldPage ? notes : problems).push({
            mode: m,
            state: name,
            key,
            kind: oldPage ? "newly measured, already failing" : "new page fails",
            after: e,
          });
        }
      }
      continue;
    }

    // Axe ratchet.
    for (const rule of new Set([...Object.keys(b.axe), ...Object.keys(c.axe)])) {
      const before = b.axe[rule] ?? 0;
      const after = c.axe[rule] ?? 0;
      if (after > before) problems.push({ mode: m, state: name, key: `axe:${rule}`, kind: "axe count rose", note: `${before} → ${after}` });
      else if (after < before) notes.push({ mode: m, state: name, key: `axe:${rule}`, kind: "axe count fell", note: `${before} → ${after}` });
    }

    const keys = new Set([...Object.keys(b.entries), ...Object.keys(c.entries)]);
    for (const key of [...keys].sort()) {
      const before = b.entries[key];
      const after = c.entries[key];
      if (before && after && sameLook(before, after)) continue;
      const p: Problem = { mode: m, state: name, key, kind: "", before, after };

      if (!after) {
        p.kind = "removed";
        if (expectMode === "migrate") notes.push(p);
        else problems.push(p);
        continue;
      }
      if (!before) {
        p.kind = "added";
        if (expectMode !== "migrate") problems.push(p);
        else if (statusOf(after) === "fail") problems.push({ ...p, kind: "added, fails" });
        else if (statusOf(after) === "unmeasurable") notes.push({ ...p, kind: "added, unmeasurable" });
        else notes.push(p);
        continue;
      }
      // Changed.
      if (expectMode === "identical") {
        problems.push({ ...p, kind: "changed" });
      } else if (expectMode === "raise") {
        if (notWorse(before, after)) notes.push({ ...p, kind: "raised" });
        else problems.push({ ...p, kind: "changed, contrast fell" });
      } else {
        const st = statusOf(after);
        if (st === "pass" || st === "exempt") notes.push({ ...p, kind: "changed" });
        else if (st === "unmeasurable") notes.push({ ...p, kind: "changed, unmeasurable" });
        else if (statusOf(before) === "fail" && notWorse(before, after)) notes.push({ ...p, kind: "changed, still failing (not worse)" });
        else problems.push({ ...p, kind: "changed, fails" });
      }
    }
  }
}

// ── Freshness: the committed baseline must equal this run ──────────────────
if (flag("check-fresh")) {
  for (const m of MODES) {
    const committed = join(CENSUS_BASELINE_DIR, `${m}.json`);
    // Equivalent, not byte-equal: pixel-sampled entries may wobble within
    // SAMPLE_TOLERANCE between machines without the baseline being stale.
    if (!existsSync(committed) || !sameCensus(JSON.parse(readFileSync(committed, "utf8")) as CensusFile, current[m])) {
      problems.push({
        mode: m,
        state: "*",
        key: "*",
        kind: "baseline stale",
        note: "the committed baseline does not match what this branch renders; run pnpm census:update and commit it",
      });
    }
  }
}

// ── Report ─────────────────────────────────────────────────────────────────
const fmt = (e?: CensusEntry) => (e ? `\`${e.fg}\` on \`${e.bg}\` · ${e.ratio}:1 · Lc ${e.lc} (${statusOf(e)})` : "—");
const row = (p: Problem) =>
  `| ${p.mode} | ${p.state} | ${p.kind} | ${(p.after ?? p.before)?.text?.replace(/\|/g, "\\|") ?? p.key} | ${fmt(p.before)} | ${p.after ? fmt(p.after) : (p.note ?? "—")} |`;
const table = (rows: Problem[], limit = auditing ? 3000 : 200) =>
  rows.length
    ? [
        `| mode | state | what | text | ${auditing ? "in Classic" : "before"} | ${auditing ? "in this look" : "after"} |`,
        "|---|---|---|---|---|---|",
        ...rows.slice(0, limit).map(row),
        ...(rows.length > limit ? [`| … | | ${rows.length - limit} more | | | |`] : []),
      ].join("\n")
    : "_none_";

const known = MODES.map((m) => {
  const all = Object.values(current[m].states).flatMap((s) => Object.values(s.entries));
  const count = (st: string) => all.filter((e) => statusOf(e) === st).length;
  return `- **${m}:** ${Object.keys(current[m].states).length} states, ${all.length} text pairs. ${count("fail")} failing${auditing ? "" : " (known debt, may not grow)"}, ${count("unmeasurable")} unmeasurable, ${count("exempt")} exempt (disabled).`;
});

const report = [
  `## Color census: ${problems.length ? "❌" : "✅"} ${auditing ? `audit of the \`${palette || "classic"}\` look` : `\`--expect=${expectMode}\``}`,
  "",
  ...known,
  "",
  `### ${auditing ? "Unreadable in this look but not in Classic, or worse than Classic" : "Must fix before merge"} (${problems.length})`,
  table(problems),
  "",
  `<details><summary>For review (${notes.length}): ${auditing ? "unreadable in Classic too and not worse (existing debt), unmeasurable" : "allowed changes, improvements, newly measured debt"}</summary>`,
  "",
  table(notes),
  "",
  "</details>",
  "",
].join("\n");
writeFileSync(join(CENSUS_OUTPUT_DIR, "report.md"), report);

console.log(known.join("\n"));
if (problems.length) {
  console.error(`\n✗ color census (--expect=${expectMode}): ${problems.length} problem(s). Full table: test-results/census/report.md`);
  for (const p of problems.slice(0, 25)) {
    console.error(`  - [${p.mode}] ${p.state} · ${p.kind} · ${(p.after ?? p.before)?.text ?? p.key}${p.note ? ` · ${p.note}` : ""}`);
  }
  process.exit(1);
}
console.log(`\n✓ color census (--expect=${expectMode}): ${auditing ? `nothing in the ${palette || "classic"} look reads worse than Classic` : "no regressions"}; ${notes.length} item(s) for review in test-results/census/report.md`);
