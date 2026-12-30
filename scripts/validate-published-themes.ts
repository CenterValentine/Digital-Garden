/**
 * Published themes (PUBLISHED-THEMES-PLAN). Pins:
 *  1. Every starting theme is readable, in light and in dark.
 *  2. Every publishing block is left out of theming.
 *  3. The page parts and Growth Rings' geometry behave.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { over, parseColor, wcagRatio, WCAG_TEXT_MIN } from "../lib/design/palettes/contrast";
import { themeCss } from "../lib/domain/publishing/themes/css";
import { arrangeParts, shownParts } from "../lib/domain/publishing/themes/parts";
import { markRings, MAX_RINGS, ringRadii } from "../lib/domain/publishing/themes/rings";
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

const TEXT: (keyof ThemeColors)[] = ["ink", "title", "heading", "body", "muted", "faint", "link", "linkHover"];
const GROUNDS: (keyof ThemeColors)[] = ["bg", "card", "cardHover"];
for (const id of THEME_IDS) {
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

// Page parts: a directory always lists what is inside it.
check(shownParts("section", [{ id: "sections", on: false }]).includes("sections"), "sections stay on a section page");
check(!shownParts("front", [{ id: "hero", on: false }]).includes("hero"), "a part can be turned off");
check(shownParts("front").join() === "hero,newest,sections,recent", "front defaults");
check(!shownParts("section").includes("recent"), "recent-from-anywhere starts off");
check(
  arrangeParts("front", [{ id: "recent", on: true }, { id: "nope", on: true }, { id: "recent", on: false }])
    .map((part) => part.id)
    .join() === "recent,hero,newest,sections",
  "saved order first, unknown and repeated parts dropped, the rest appended",
);

// Growth Rings: rings only grow, and stay inside the drawing.
for (const minutes of [[5], [1, 1, 1], Array.from({ length: MAX_RINGS }, (_, i) => (i % 9) + 1), [600, 1]]) {
  const radii = ringRadii(minutes);
  check(radii.every((r, i) => i === 0 || r > radii[i - 1] + 2), `rings grow apart (${minutes.length})`);
  check(radii.at(-1)! <= 325, `rings fit the drawing (${minutes.length}: ${radii.at(-1)})`);
}
check(ringRadii([]).length === 0, "no articles, no rings");
check(markRings(0).length === 1 && markRings(40).length === 7, "a section's mark has one to seven rings");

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
