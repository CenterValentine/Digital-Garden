/**
 * The Claude Code skill the Desktop app installs (LIVE-DEMOS-PLAN §14.7),
 * generated from the ONE guidance source, extensions/live-demos/lib/ai-guidance.ts.
 *
 *   pnpm demos:guidance          rewrite the committed SKILL.md
 *   pnpm demos:guidance:check    fail when the committed copy has drifted (in `build`)
 *
 * The server instructions and the tool results read ai-guidance.ts at runtime;
 * the skill ships inside the Desktop app, so it is a generated file and this
 * gate keeps the three saying the same thing.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { claudeCodeSkillMarkdown } from "../extensions/live-demos/lib/ai-guidance";

const SKILL_PATH = resolve(__dirname, "../desktop/resources/claude-plugin/plugins/digital-garden/skills/live-demos/SKILL.md");

const expected = claudeCodeSkillMarkdown();
if (process.argv.includes("--check")) {
  let committed = "";
  try {
    committed = readFileSync(SKILL_PATH, "utf8");
  } catch {
    committed = "";
  }
  if (committed !== expected) {
    console.error(`✗ ${SKILL_PATH} is out of date with extensions/live-demos/lib/ai-guidance.ts.\n  Run: pnpm demos:guidance`);
    process.exit(1);
  }
  console.log("✓ demos:guidance:check — the Claude Code skill matches the guidance source");
} else {
  writeFileSync(SKILL_PATH, expected);
  console.log(`wrote ${SKILL_PATH}`);
}
