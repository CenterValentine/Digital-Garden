/**
 * Published themes (PUBLISHED-THEMES-PLAN). Pins three things:
 *  1. "Today" is the variables' defaults, so picking it changes nothing.
 *  2. Every other starting theme is readable, in light and in dark.
 *  3. Every publishing block is left out of theming.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { over, parseColor, wcagRatio, WCAG_TEXT_MIN } from "../lib/design/palettes/contrast";
import { colorVariables, themeCss } from "../lib/domain/publishing/themes/css";
import { STARTING_THEMES } from "../lib/domain/publishing/themes/starting";
import { THEME_IDS, type ThemeColors } from "../lib/domain/publishing/themes/types";

let failures = 0;
function check(ok: boolean, label: string) {
  if (!ok) {
    failures += 1;
    console.error(`FAIL ${label}`);
  }
}

const css = readFileSync(join(process.cwd(), "app/published-theme.css"), "utf8");

/** The declarations of the first rule that starts at `start`. */
function declarations(start: RegExp): Map<string, string> {
  const at = css.search(start);
  check(at >= 0, `app/published-theme.css has no rule ${start}`);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  return new Map(
    [...body.matchAll(/(--pub-[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
  );
}

const today = STARTING_THEMES.today;
for (const [mode, defaults] of [
  ["light", declarations(/^:root,/m)],
  ["dark", declarations(/^\.dark,/m)],
] as const) {
  for (const [name, value] of Object.entries(colorVariables(today[mode]))) {
    check(defaults.get(name) === value, `today ${mode} ${name}: CSS has "${defaults.get(name)}", theme has "${value}"`);
  }
}
check(themeCss(today) === "", "today emits no overrides");

const TEXT: (keyof ThemeColors)[] = ["ink", "title", "heading", "body", "muted", "faint", "link", "linkHover"];
const GROUNDS: (keyof ThemeColors)[] = ["bg", "card", "cardHover"];
for (const id of THEME_IDS) {
  if (id === "today") continue;
  const theme = STARTING_THEMES[id];
  check(themeCss(theme).includes(".dark .public-route{"), `${id} overrides dark too`);
  for (const mode of ["light", "dark"] as const) {
    const colors = theme[mode];
    for (const ground of GROUNDS) {
      const under = parseColor(colors[ground]).rgb;
      for (const text of TEXT) {
        const ratio = wcagRatio(over(parseColor(colors[text]), under), under);
        check(ratio >= WCAG_TEXT_MIN, `${id} ${mode}: ${text} on ${ground} is ${ratio.toFixed(2)}:1`);
      }
    }
  }
}

const blocks = join(process.cwd(), "extensions/publishing/blocks");
const types = new Set(
  readdirSync(blocks).flatMap((file) =>
    [...readFileSync(join(blocks, file), "utf8").matchAll(/"data-block-type": *"([A-Za-z]+)"/g)].map((m) => m[1]),
  ),
);
for (const type of types) {
  check(css.includes(`[data-block-type="${type}"]`), `block ${type} isn't left out of theming`);
}

if (failures) {
  console.error(`published themes: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`published themes: ok (${THEME_IDS.length} themes, ${types.size} blocks left alone)`);
