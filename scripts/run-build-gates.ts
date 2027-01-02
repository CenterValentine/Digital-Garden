/**
 * Run every validation gate listed in `scripts/build-gates.txt`.
 *
 * One list, two callers: `pnpm build` and the `gates` job in quality.yml both
 * run `pnpm ci:gates`, so a gate cannot run in one and be forgotten in the other.
 *
 * WHY A FILE: the gates used to be ~115 `&&` steps on the one-line `build`
 * script, and this runner parsed that line. Git merges by line, so any two
 * branches that each added a gate conflicted, and a bad resolution could drop a
 * gate from the build and CI at once without failing anything. One name per
 * line merges cleanly, and the checks below catch a gate that goes missing.
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const GATES_FILE = "scripts/build-gates.txt";

/**
 * `*:check` scripts that are deliberately NOT gates, each with its reason. Any
 * other `*:check` script must be in the gate file.
 */
const NOT_GATES: Record<string, string> = {
  "collab:env:check": "reads this machine's environment variables, not the code",
  "reader:check": "run by hand; was never in the build chain",
  "capture:check": "run by hand; was never in the build chain",
  "blocks:catalog:check": "run by hand; was never in the build chain",
};

interface GateResult {
  name: string;
  ok: boolean;
  seconds: number;
}

function readGates(): string[] {
  return readFileSync(resolve(process.cwd(), GATES_FILE), "utf8")
    .split("\n")
    .map((line) => line.replace(/#.*/, "").trim())
    .filter(Boolean);
}

/** Everything wrong with the list itself, found before any gate runs. */
function findListProblems(gates: string[], scripts: Record<string, string>): string[] {
  const problems: string[] = [];
  const listed = new Set(gates);

  if (gates.length === 0) problems.push(`${GATES_FILE} lists no gates, so this run would prove nothing.`);

  for (const name of listed) {
    if (!scripts[name]) problems.push(`${GATES_FILE} lists "${name}", but package.json has no such script.`);
    if (name in NOT_GATES) problems.push(`"${name}" is both in ${GATES_FILE} and in NOT_GATES. Remove one.`);
  }
  for (const name of gates.filter((gate, index) => gates.indexOf(gate) !== index)) {
    problems.push(`${GATES_FILE} lists "${name}" twice.`);
  }
  for (const name of Object.keys(scripts)) {
    if (name.endsWith(":check") && !listed.has(name) && !(name in NOT_GATES)) {
      problems.push(
        `"${name}" is a check that nothing runs. Add it to ${GATES_FILE}, or to NOT_GATES in scripts/run-build-gates.ts with a reason.`
      );
    }
  }
  for (const name of Object.keys(NOT_GATES)) {
    if (!scripts[name]) problems.push(`NOT_GATES names "${name}", but package.json has no such script.`);
  }

  // A branch cut before this file existed still adds its gate to `build`.
  const buildSteps = (scripts.build ?? "").split("&&").map((step) => step.trim());
  if (!buildSteps.includes("pnpm ci:gates")) {
    problems.push("The `build` script does not run `pnpm ci:gates`, so a local build would skip every gate.");
  }
  for (const step of buildSteps) {
    if (/^pnpm\s.*:(check|smoke)$/.test(step)) {
      problems.push(`The \`build\` script runs "${step}" directly. Move it to ${GATES_FILE}, or CI will not run it.`);
    }
  }
  return problems;
}

const { scripts = {} } = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as {
  scripts?: Record<string, string>;
};
const gates = readGates();
const problems = findListProblems(gates, scripts);
if (problems.length > 0) {
  console.error(`The gate list has ${problems.length} problem(s); no gate was run:\n`);
  for (const problem of problems) {
    console.error(`  ✗ ${problem}`);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=Gate list::${problem}`);
  }
  process.exit(1);
}
console.log(`Running ${gates.length} gates from ${GATES_FILE}:\n`);

const results: GateResult[] = [];
for (const name of gates) {
  const started = Date.now();
  const run = spawnSync("pnpm", [name], { stdio: "inherit", shell: false });
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  // A signal (null status) is a failure, not a pass.
  const ok = run.status === 0;
  results.push({ name, ok, seconds });
  if (!ok) {
    console.error(
      `\n✗ ${name} FAILED (exit ${run.status ?? `signal ${run.signal}`}) — stopping, as \`build\` would.\n`
    );
    // One job runs every gate, so name the failing one where the PR shows it:
    // a red check with this annotation says which area broke without a log dive.
    if (process.env.GITHUB_ACTIONS) {
      console.log(`::error title=Gate failed: ${name}::pnpm ${name} failed. Run it locally to iterate.`);
    }
    break;
  }
}

console.log("\n─── summary ───");
for (const r of results) {
  console.log(`  ${r.ok ? "PASS" : "FAIL"}  ${r.name.padEnd(26)} ${r.seconds}s`);
}

// The job summary (the Checks tab) gets the same table as a markdown list.
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = results.map((r) => `| ${r.ok ? "✅" : "❌"} | \`${r.name}\` | ${r.seconds}s |`);
  const notRunNames = gates.slice(results.length).map((name) => `| ⏭ | \`${name}\` | not run |`);
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    ["## Validation gates", "", "| | gate | time |", "|---|---|---|", ...rows, ...notRunNames, ""].join("\n"),
  );
}

const failed = results.filter((r) => !r.ok);
const notRun = gates.length - results.length;
if (failed.length > 0) {
  console.error(
    `\n${failed.length} gate(s) failed${notRun > 0 ? `, ${notRun} not run` : ""}: ${failed
      .map((r) => r.name)
      .join(", ")}`
  );
  process.exit(1);
}
console.log(`\nAll ${results.length} gates passed.`);
