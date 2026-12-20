/**
 * brand:check — the platform is thinketh; "NoteTrellis" may only survive where
 * it is still true (THINKETH-REBRAND-PLAN.md R6).
 *
 * notetrellis.com did not disappear: it became the Live Demos origin
 * (LIVE-DEMOS-PLAN D7), so the demo extension, its fixtures and the env
 * example name it on purpose. The slug stays reserved, the old marketing paths
 * still redirect, and docs keep their history. Anything else — a sign-in link,
 * page copy, a comment that sends a reader to the old domain — fails here.
 *
 * Run: `pnpm brand:check` (in `build`, so `ci:gates` runs it too).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const PATTERN = /note[\s-]?trellis/i;

/** Path prefixes where the old name is correct. Keep each one justified. */
const ALLOW: ReadonlyArray<readonly [string, string]> = [
  ["extensions/live-demos/", "notetrellis.com is the Live Demos origin (D7)"],
  ["scripts/validate-live-demos.ts", "demo-origin fixtures"],
  ["scripts/validate-demo-tools.ts", "demo-origin fixtures"],
  [".env.docker.example", "documents the production LIVE_DEMOS_ORIGIN"],
  ["lib/domain/tenancy/reserved-slugs.ts", "the old brand stays reserved"],
  ["lib/domain/platform/routes.ts", "redirects the superseded NoteTrellis pages"],
  ["scripts/validate-platform-routes.ts", "tests those redirects"],
  ["scripts/validate-brand.ts", "this gate"],
  ["docs/", "plans, runbooks and history record what was"],
];

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\n")
  .filter(Boolean)
  .filter((f) => !ALLOW.some(([prefix]) => f.startsWith(prefix)))
  .filter((f) => !/\.(png|jpe?g|gif|webp|ico|icns|woff2?|ttf|otf|pdf|mp4|zip|xlsx)$/i.test(f))
  .filter((f) => !f.startsWith("lib/database/generated/"));

const hits: string[] = [];
for (const file of files) {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue; // deleted in the working tree, or a directory entry
  }
  if (!PATTERN.test(text)) continue;
  text.split("\n").forEach((line, i) => {
    if (PATTERN.test(line)) hits.push(`  ${file}:${i + 1}: ${line.trim().slice(0, 140)}`);
  });
}

if (hits.length) {
  console.error(`brand:check — "NoteTrellis" outside the allowlist (the platform is thinketh.is):\n${hits.join("\n")}`);
  console.error("\nIf the old name is genuinely right there, add the path to ALLOW in scripts/validate-brand.ts with a reason.");
  process.exit(1);
}
console.log(`brand:check — ${files.length} files clean; ${ALLOW.length} allowlisted paths.`);
