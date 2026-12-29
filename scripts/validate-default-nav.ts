/**
 * Gate: the default top bar wears thinketh without touching anything else.
 *
 *   pnpm default-nav:check
 *
 * `components/client/nav/NavBar.tsx` is mounted once, by the root layout, and
 * hidden (`.notes-route-hides-default-nav`) on every surface that draws its own
 * chrome. It shows only on the utility pages outside the IDE (approvals, the open
 * launcher, shared links, design system, help). `/inbox` is not one: it redirects
 * into the IDE. Restyling it is safe exactly as long as:
 *
 *   A. FOOTPRINT: it stays `fixed`, 72px, z-100, so <main>'s `pt-20` clears it
 *      and no page below it moves.
 *   B. ONE MOUNT: only the root layout imports it, inside the wrapper the hide
 *      rules target. (NotesNavBar, the IDE's bar, is a different component.)
 *   C. SCOPE: every rule in navbar.css starts with `.th-bar`, and every rule in
 *      thinketh-lockup.css with `.th-lockup`, so no selector can reach another
 *      page; and the bar never carries the `.thinketh` marker, which repaints
 *      the page and would hide the bar itself.
 *   D. SAME BEHAVIOUR: same links, same session fetch, same sign-out sequence.
 *   E. THE LOGO IS THE HOME PAGE'S: both bars render the one shared
 *      ThinkethLockup (the engraving bare, no ring or tile), the "David's"
 *      medallion components are deleted, and the IDE's gold-ring medallion with
 *      its two opaque day/night drawings is gone from NotesLogo.
 *   F. ACCESSIBLE NAMES: an aria-label may sit only on the <nav> landmark;
 *      everything with visible text is named by that text (WCAG 2.5.3 Label in
 *      Name). The color census counts axe's label-content-name-mismatch per
 *      state and fails a PR when it rises, which an aria-label on the brand
 *      link did.
 *   G. THEME: the bars' stylesheets name no colour at all. Colour comes from
 *      palette variables (and the engraving is painted in `currentColor`), so
 *      the bars follow the Look chosen in Settings → Appearance (Classic,
 *      Thinketh and its accents), light and dark. The regions gate reads only
 *      .ts/.tsx, so it cannot see these stylesheets; this rule does. Every
 *      variable they read must be a key all palettes define.
 *
 * Mutation-tested: each rule fails when its invariant is broken.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { PALETTES } from "../lib/design/palettes";

const ROOT = path.resolve(__dirname, "..");
let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`  ✓ ${name}`);
}
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const stripCss = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const stripTs = (ts: string) => ts.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(path.join(ROOT, dir))) {
    if (entry === "node_modules" || entry === ".next" || entry.startsWith(".")) continue;
    const rel = `${dir}/${entry}`;
    if (statSync(path.join(ROOT, rel)).isDirectory()) walk(rel, out);
    else if (/\.(tsx?|css)$/.test(entry)) out.push(rel);
  }
  return out;
}

const NAV = "components/client/nav/NavBar.tsx";
const LOGO = "components/client/logo/NotesLogo.tsx";
const LOCKUP = "components/client/logo/ThinkethLockup.tsx";
const CSS = "components/client/nav/navbar.css";
const LOCKUP_CSS = "components/client/logo/thinketh-lockup.css";
const nav = stripTs(read(NAV));
const css = stripCss(read(CSS));
const lockup = stripTs(read(LOCKUP));
const lockupCss = stripCss(read(LOCKUP_CSS));
// Each stylesheet and the prefix every one of its selectors must start with.
const SHEETS = [
  { file: CSS, css, prefix: ".th-bar" },
  { file: LOCKUP_CSS, css: lockupCss, prefix: ".th-lockup" },
];

console.log("default nav");

check("A. footprint: fixed, 72px, z-100 (so <main>'s pt-20 still clears it)", () => {
  const tag = /<nav\b[^>]*className="([^"]*)"/.exec(nav)?.[1] ?? "";
  for (const cls of ["fixed", "top-0", "left-0", "right-0", "z-[100]", "h-[72px]"]) {
    assert.ok(tag.split(/\s+/).includes(cls), `the <nav> lost "${cls}" (has: ${tag})`);
  }
  assert.ok(/pt-20/.test(read("app/layout.tsx")), "app/layout.tsx no longer pads <main> with pt-20; the bar's 72px footprint was sized against it");
});

check("B. one mount: only the root layout imports NavBar, inside the hide wrapper", () => {
  const importers = [...walk("app"), ...walk("components"), ...walk("extensions"), ...walk("lib")]
    .filter((f) => f.endsWith(".tsx") || f.endsWith(".ts"))
    .filter((f) => /from\s+["'][^"']*client\/nav\/NavBar["']|from\s+["']\.\/NavBar["']/.test(stripTs(read(f))));
  assert.deepEqual(importers, ["app/layout.tsx"], `NavBar imported by: ${importers.join(", ") || "nobody"}`);
  const layout = stripTs(read("app/layout.tsx"));
  assert.ok(/<div className="notes-route-hides-default-nav">\s*<NavBar \/>\s*<\/div>/.test(layout), "the root layout must mount <NavBar /> inside .notes-route-hides-default-nav");
});

check("C. scope: every selector starts with its sheet's prefix; the bar never wears .thinketh", () => {
  for (const sheet of SHEETS) {
    const rules = sheet.css.replace(/@media[^{]*\{/g, "").split("{");
    const selectors: string[] = [];
    for (const chunk of rules) {
      const head = chunk.split("}").pop() ?? "";
      for (const sel of head.split(",")) if (sel.trim()) selectors.push(sel.trim());
    }
    assert.ok(selectors.length > 8, `${sheet.file}: parsed only ${selectors.length} selectors; the parser is wrong`);
    for (const sel of selectors) assert.ok(sel.startsWith(sheet.prefix), `${sheet.file}: selector "${sel}" does not start with ${sheet.prefix} and could reach other pages`);
    assert.ok(!/\bthinketh\b/.test(sheet.css.replace(/\.th-(bar|lockup)[\w-]*/g, "")), `${sheet.file} names .thinketh (that marker repaints the page and hides this bar)`);
    assert.ok(!/(^|\s)(html|body|main|:root)\b/.test(selectors.join("\n")), `${sheet.file} has a global selector`);
  }
  assert.ok(!/className="[^"]*\bthinketh\b/.test(nav), "NavBar.tsx wears the .thinketh marker class");
});

check("D. same behaviour: links, session fetch, sign-out sequence", () => {
  for (const href of ['"/"', '"/about"', '"/content"', '"/contact"', '"/sign-in"']) assert.ok(nav.includes(`href: ${href}`) || nav.includes(`href=${href}`), `lost the link to ${href}`);
  assert.ok(nav.includes('fetch("/api/auth/session")'), "the session fetch changed");
  const signOut = nav.slice(nav.indexOf("handleSignOut = async"));
  const order = ['fetch("/api/auth/sign-out", { method: "POST" })', "setSession(null)", "forgetAccountBrowserState()", 'publishSignedOut("manual")', 'router.push("/")', "router.refresh()"].map((s) => signOut.indexOf(s));
  assert.ok(order.every((i) => i >= 0), "the sign-out sequence lost a step");
  assert.deepEqual([...order].sort((a, b) => a - b), order, "the sign-out steps are out of order");
  assert.ok(nav.includes("session.user.username"), "the signed-in name is no longer shown");
});

check("E. the old brand is gone: no medallion components, no importers", () => {
  for (const gone of ["components/client/logo/NavBarLogo.tsx", "components/client/logo/CompactLogo.tsx"]) {
    assert.ok(!existsSync(path.join(ROOT, gone)), `${gone} is back (it drew the personal "David's" medallion)`);
  }
  const stale = [...walk("app"), ...walk("components"), ...walk("extensions")].filter((f) => /\b(NavBarLogo|CompactLogo)\b/.test(stripTs(read(f))) && !/StaticCompactLogo/.test(f));
  assert.deepEqual(stale.filter((f) => /import[^;]*\b(NavBarLogo|CompactLogo)\b/.test(stripTs(read(f)))), [], "something still imports a removed logo component");
  const logo = stripTs(read(LOGO));
  for (const [file, src] of [[NAV, nav], [LOGO, logo]] as const) {
    assert.ok(/import ThinkethLockup from "\.\.?\/(logo\/)?ThinkethLockup"/.test(src) && src.includes("<ThinkethLockup"), `${file} no longer renders the shared ThinkethLockup, so it can drift from the home page's logo`);
  }
  assert.ok(lockup.includes("logo-tree-night-cut.png"), "the lockup no longer draws the thinketh tree, the logo the rest of thinketh uses");
  assert.ok(!/mark\.svg/.test(nav + logo + lockup), "a bar is back on the small app-icon mark instead of the thinketh tree");
  // The home page draws the engraving bare: no ring and no tile behind it.
  assert.ok(!/logo-tree-(day|night)\.png/.test(logo), "NotesLogo is back on the medallion's opaque day/night drawings");
  assert.ok(!/border-gold-primary|rounded-full|overflow-hidden/.test(logo), "NotesLogo has the medallion's ring or circular clip again");
  assert.ok(!/border-radius:\s*50%|border-radius:\s*999px/.test(lockupCss), "the lockup is clipped to a circle again; the home page's engraving is bare");
});

check("F. accessible names: aria-label only on the <nav> landmark; visible text names the rest", () => {
  const labelled: string[] = [];
  for (let at = nav.indexOf("aria-label="); at >= 0; at = nav.indexOf("aria-label=", at + 1)) {
    const tag = /^<(\w+)/.exec(nav.slice(nav.lastIndexOf("<", at)));
    labelled.push(tag ? tag[1] : "?");
  }
  assert.deepEqual(labelled, ["nav"], `aria-label on ${labelled.filter((t) => t !== "nav").join(", ")}: it overrides the visible text (WCAG 2.5.3); let the text name it`);
});

check("G. theme: the stylesheets name no colour; every variable they read is a palette key", () => {
  // A colour literal is a hex, a colour function, or a bare white/black. `white-space` is not
  // one, nor is `color-mix` or a system colour keyword like CanvasText.
  const literal = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(|(?<![\w-])(?:white|black)(?![\w-])/g;
  for (const sheet of SHEETS) {
    const found = (sheet.css.match(literal) ?? []).map((m) => m.toLowerCase());
    assert.deepEqual(found, [], `${sheet.file} hard-codes ${found.join(", ")}: use a palette variable (--card, --foreground, --border, --gold-primary) or currentColor, so the bar follows the chosen Look`);
    // Every palette variable it reads (fonts and the lockup's own custom properties aside) must
    // exist in every palette, or the browser drops the declaration and the colour silently
    // falls back to an inherited one.
    const vars = [...new Set([...sheet.css.matchAll(/var\(--([\w-]+)\)/g)].map((m) => m[1]).filter((n) => !n.startsWith("font-") && !n.startsWith("th-lockup-")))];
    for (const palette of PALETTES) {
      for (const name of vars) assert.ok(name in palette.light, `palette "${palette.id}" has no "${name}" key, but ${sheet.file} reads var(--${name})`);
    }
  }
  const all = SHEETS.flatMap((sheet) => [...sheet.css.matchAll(/var\(--([\w-]+)\)/g)].map((m) => m[1]));
  for (const need of ["foreground", "card", "border", "gold-primary"]) assert.ok(all.includes(need), `no stylesheet reads var(--${need}); the parser or the design changed`);
  assert.ok(/background-color:\s*currentColor/.test(lockupCss), "the engraving is no longer painted in currentColor, so it would not follow the bar's ink");
});

console.log(`\n${checks} checks passed.`);
