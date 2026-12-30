/**
 * Palette gate. A palette cannot ship unless every text/background pair it
 * defines clears the contrast floor, in both modes.
 *
 * Checks, in order:
 *   1. app/palettes.generated.css is exactly what the palette files produce.
 *   1b. The CSS RESOLVES to every palette's full values, in light, dark and inside a nested
 *      `.dark` wrapper (the cascade is simulated). Accent variants are written as small diffs
 *      from their base, so this is what proves the trim did not move a color.
 *   2. Palette ids are unique kebab-case, and the default exists.
 *   3. Every variable named in lib/design/palettes/pairs.ts exists, and (for
 *      every palette except Classic) light and dark define identical keys, so a
 *      dark surface can never inherit a light-theme value by omission.
 *   4. Every token pair clears WCAG 4.5:1 and APCA 45 (content) / 30 (fine print). Every
 *      palette except Classic also clears them for the brand ramps read as text and for the
 *      label on a gold-ramp fill (pairs.ts RAMP_TEXT_PAIRS / RAMP_FILL_PAIRS).
 *      Pairs a palette lists in `knownFailures` are tolerated; one that starts
 *      passing must be removed from the list, so the list only shrinks.
 *   4b. Every surface, in both modes: an opaque bg; ink, muted, accent, brand and
 *      heading each clear the content floor on it; edge is at least 3:1.
 *      There is NO known-failures list for surfaces, Classic included: nothing
 *      uses them yet, so they can simply be right.
 *
 *   4c. Washes (hover / pressed veils): translucent, and every surface ink still
 *      clears the content floor over both veils on every surface a veil may sit on.
 *      Text on a hovered row is still text.
 *
 *   5. The pre-hydration script (lib/features/theme/script.ts) picks the right
 *      `data-palette` for saved, absent, unknown and corrupt preferences. It runs
 *      before React on every page, so it is executed here against a fake DOM.
 *
 *   6. No background uses the text token, solid OR translucent. `bg-primary` /
 *      `bg-destructive` (any opacity, any hover/data variant, gradient stops, and
 *      `color-mix` with `var(--primary)`) must use `-fill`: a fill and the text
 *      color of the same hue need opposite lightness on a dark ground, and sharing
 *      one token is how 196 text uses went unreadable. Tints were once exempt
 *      ("they sit behind the text"), which is exactly how retuning the dark text
 *      token for text-on-dark lightened every `bg-primary/10` card behind its own
 *      text and failed the census (PR #380). The tint source is the fill token, so
 *      tuning text can never move a surface.
 *
 * Run: pnpm palettes:check          (CI + build)
 *      pnpm palettes:check --write-known   rewrite Classic's knownFailures
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import vm from "node:vm";
import { join, resolve } from "node:path";
import { DEFAULT_PALETTE_ID, PALETTES } from "../lib/design/palettes";
import type { Palette, PaletteVars } from "../lib/design/palettes";
import { over, parseColor, scorePair, wcagRatio } from "../lib/design/palettes/contrast";
import type { Rgb } from "../lib/design/palettes/contrast";
import { RAMP_FILL_PAIRS, RAMP_TEXT_PAIRS, TEXT_PAIRS } from "../lib/design/palettes/pairs";
import { SURFACES, WASH_SURFACES } from "../lib/design/palettes/types";
import { THEME_SCRIPT } from "../lib/features/theme/script";
import {
  fullVars,
  PALETTES_CSS,
  ROLES_CSS,
  readPalettesCss,
  readRolesCss,
  renderPalettesCss,
  renderRolesCss,
} from "./generate-palettes";

const MODES = ["light", "dark"] as const;
const WRITE_KNOWN = process.argv.includes("--write-known");
const errors: string[] = [];

/** The value a mode resolves to: dark inherits light for keys it omits. */
function resolveVar(p: Palette, mode: "light" | "dark", name: string): string | undefined {
  return (mode === "dark" ? p.dark[name] : undefined) ?? p.light[name];
}

function resolveRgb(p: Palette, mode: "light" | "dark", name: string, page: Rgb | null): Rgb {
  const raw = resolveVar(p, mode, name);
  if (raw === undefined) throw new Error(`${p.id} ${mode}: --${name} is not defined`);
  const c = parseColor(raw);
  if (c.alpha >= 1) return c.rgb;
  if (!page) throw new Error(`${p.id} ${mode}: --${name} is translucent but has no opaque page to sit on`);
  return over(c, page);
}

// 1. Generated CSS is current.
// A palette with a surface or field missing makes the generator throw; report
// that as a gate error (the per-surface check below names exactly what is missing).
try {
  if (readPalettesCss() !== renderPalettesCss()) {
    errors.push(`${PALETTES_CSS} is stale. Run: pnpm palettes:build`);
  }
  if (readRolesCss() !== renderRolesCss()) {
    errors.push(`${ROLES_CSS} is stale. Run: pnpm palettes:build`);
  }
} catch (e) {
  errors.push(`cannot generate palette CSS (${(e as Error).message}); see the surface errors below`);
}

// 1b. The generated CSS must RESOLVE to every palette's full values. Accent variants are written
// as small diffs from a base, and a `.dark` wrapper inside a light <html> must re-resolve too (the
// embed shells paint one without always flipping <html>). Both are cascade questions, so the
// cascade is simulated: every rule's selector is matched against an element, specificity and source
// order decide, and the result is compared to what the palette file says. A selector this simulator
// does not understand is an error, so the generator cannot start emitting one unchecked.
type Spec = [number, number, number];
interface CssRule { selectors: string[]; decls: Array<[string, string]>; index: number }

function parseCssRules(css: string): CssRule[] {
  const rules: CssRule[] = [];
  const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1].split(",").map((x) => x.trim()).filter(Boolean);
    const decls = [...m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1].slice(2), d[2].trim()] as [string, string]);
    rules.push({ selectors, decls, index: rules.length });
  }
  return rules;
}

type Where = { attr: string | null; element: "html" | "wrapper"; dark: boolean };

function matchSelector(sel: string, w: Where): Spec | null {
  if (sel === ":root") return w.element === "html" ? [0, 1, 0] : null;
  if (sel === ".dark") return w.dark ? [0, 1, 0] : null;
  let m = /^html\[data-palette="([a-z0-9-]+)"\]$/.exec(sel);
  if (m) return w.element === "html" && w.attr === m[1] ? [0, 1, 1] : null;
  m = /^html\[data-palette="([a-z0-9-]+)"\]\.dark$/.exec(sel);
  if (m) return w.element === "html" && w.dark && w.attr === m[1] ? [0, 2, 1] : null;
  m = /^html\[data-palette="([a-z0-9-]+)"\] \.dark$/.exec(sel);
  if (m) return w.element === "wrapper" && w.attr === m[1] ? [0, 2, 1] : null;
  throw new Error(`the palette CSS uses a selector the gate cannot simulate: ${sel}`);
}

function cascade(rules: CssRule[], w: Where, inherited: PaletteVars = {}): PaletteVars {
  const hits: Array<{ spec: Spec; index: number; rule: CssRule }> = [];
  for (const rule of rules) {
    let best: Spec | null = null;
    for (const sel of rule.selectors) {
      const s = matchSelector(sel, w);
      if (s && (!best || s[0] * 1e6 + s[1] * 1e3 + s[2] > best[0] * 1e6 + best[1] * 1e3 + best[2])) best = s;
    }
    if (best) hits.push({ spec: best, index: rule.index, rule });
  }
  hits.sort((a, b) => a.spec[0] - b.spec[0] || a.spec[1] - b.spec[1] || a.spec[2] - b.spec[2] || a.index - b.index);
  const out: PaletteVars = { ...inherited };
  for (const h of hits) for (const [k, val] of h.rule.decls) out[k] = val;
  return out;
}

try {
  const rules = parseCssRules(renderPalettesCss());
  const cases: Array<[Palette, string | null]> = [];
  for (const p of PALETTES) cases.push([p, p.id]);
  const def = PALETTES.find((p) => p.id === DEFAULT_PALETTE_ID);
  if (def) cases.push([def, null]);
  for (const [p, attr] of cases) {
    const full = fullVars(p);
    const label = attr === null ? `${p.id} (no data-palette)` : p.id;
    const lightHtml = cascade(rules, { attr, element: "html", dark: false });
    // A dark map that omits a key inherits the light value (Classic only), so dark resolves to light + dark.
    const wantLight = full.light;
    const wantDark = { ...full.light, ...full.dark };
    const got: Array<[string, PaletteVars, PaletteVars]> = [
      ["light", lightHtml, wantLight],
      ["dark", cascade(rules, { attr, element: "html", dark: true }), wantDark],
      // A dark wrapper inside a light <html>: its own rules, over the light values it inherits.
      ["a nested .dark wrapper", cascade(rules, { attr, element: "wrapper", dark: true }, lightHtml), wantDark],
    ];
    for (const [mode, have, want] of got) {
      const bad: string[] = [];
      for (const k of new Set([...Object.keys(want), ...Object.keys(have)])) {
        if (have[k] !== want[k]) bad.push(`--${k} is ${have[k] ?? "unset"}, the palette says ${want[k] ?? "unset"}`);
      }
      if (bad.length) {
        errors.push(`palette "${label}", ${mode}: the generated CSS resolves ${bad.length} variable(s) differently from the palette file (first: ${bad.slice(0, 2).join("; ")})`);
      }
    }
  }
  if (!/^:root, \.dark \{/m.test(renderRolesCss())) {
    errors.push("roles: the base alias block must be `:root, .dark`, so a nested dark wrapper re-resolves --ink and the other aliases");
  }
} catch (e) {
  // A palette that cannot be generated is reported by check 1 and the per-surface checks;
  // an unsimulatable selector is reported here.
  if ((e as Error).message.includes("cannot simulate")) errors.push((e as Error).message);
}

// 2. Ids.
const ids = new Set<string>();
for (const p of PALETTES) {
  if (!/^[a-z][a-z0-9-]*$/.test(p.id)) errors.push(`palette id "${p.id}" must be lowercase kebab-case`);
  if (ids.has(p.id)) errors.push(`duplicate palette id "${p.id}"`);
  ids.add(p.id);
}
if (!ids.has(DEFAULT_PALETTE_ID)) errors.push(`default palette "${DEFAULT_PALETTE_ID}" is not registered`);
for (const p of PALETTES) {
  if (!p.extends) continue;
  const base = PALETTES.find((x) => x.id === p.extends);
  if (!base) errors.push(`${p.id}: extends "${p.extends}", which is not registered`);
  else if (base.extends) errors.push(`${p.id}: extends "${base.id}", which extends "${base.extends}" (one level only)`);
  else if ((base.family ?? base.id) !== (p.family ?? p.id)) errors.push(`${p.id}: extends "${base.id}" but is in a different family`);
  if (p.id === DEFAULT_PALETTE_ID) errors.push(`the default palette "${p.id}" cannot extend another`);
}
for (const p of PALETTES) {
  if (p.accent && !/^#[0-9a-fA-F]{6}$/.test(p.accent.light + "") ) errors.push(`${p.id}: accent.light must be a #rrggbb color`);
  if (p.accent && !/^#[0-9a-fA-F]{6}$/.test(p.accent.dark + "")) errors.push(`${p.id}: accent.dark must be a #rrggbb color`);
}

const classicFailures: string[] = [];
let pairCount = 0;

for (const p of PALETTES) {
  // 3. Completeness.
  if (!p.partialDark) {
    const l = new Set(Object.keys(p.light));
    const d = new Set(Object.keys(p.dark));
    for (const k of l) if (!d.has(k)) errors.push(`${p.id}: dark omits --${k} (it would inherit the light value)`);
    for (const k of d) if (!l.has(k)) errors.push(`${p.id}: light omits --${k}`);
  } else if (p.id !== "classic") {
    errors.push(`${p.id}: only Classic may set partialDark`);
  }
  if (p.id !== "classic" && p.knownFailures.length) {
    errors.push(`${p.id}: knownFailures is only for Classic; a new palette must pass outright`);
  }

  // 4. Pairs.
  const failing: string[] = [];
  for (const mode of MODES) {
    let page: Rgb | null = null;
    try {
      const raw = resolveVar(p, mode, "background");
      if (raw === undefined) throw new Error(`${p.id} ${mode}: --background is not defined`);
      const c = parseColor(raw);
      if (c.alpha < 1) throw new Error(`${p.id} ${mode}: --background must be opaque`);
      page = c.rgb;
    } catch (e) {
      errors.push((e as Error).message);
      continue;
    }
    // Classic's gold-as-text pairs stay exempt (its gold text is the old look); its gold FILLS are not.
    const pairs = p.id === "classic" ? [...TEXT_PAIRS, ...RAMP_FILL_PAIRS] : [...TEXT_PAIRS, ...RAMP_TEXT_PAIRS[mode], ...RAMP_FILL_PAIRS];
    for (const pair of pairs) {
      pairCount++;
      try {
        const bg = resolveRgb(p, mode, pair.bg, page);
        const fgRaw = resolveVar(p, mode, pair.fg);
        if (fgRaw === undefined) throw new Error(`${p.id} ${mode}: --${pair.fg} is not defined`);
        const fg = over(parseColor(fgRaw), bg);
        const s = scorePair(fg, bg, pair.tier);
        const key = `${mode}:${pair.fg}/${pair.bg}`;
        if (!s.passes) failing.push(key);
        const known = p.knownFailures.includes(key);
        if (!s.passes && !known) {
          errors.push(`${p.id} ${key} fails: ${s.ratio}:1, Lc ${s.lc} (${pair.tier === "fine" ? "fine print" : "content"})`);
        }
        if (s.passes && known) {
          errors.push(`${p.id} ${key} now passes (${s.ratio}:1, Lc ${s.lc}); remove it from knownFailures`);
        }
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
  }
  // 4b. Surfaces.
  const SURFACE_INKS = ["ink", "muted", "accent", "brand", "danger", "heading"] as const;
  for (const mode of MODES) {
    for (const name of SURFACES) {
      const spec = p.surfaces?.[mode]?.[name];
      if (!spec) {
        errors.push(`${p.id} ${mode}: surface "${name}" is missing`);
        continue;
      }
      try {
        const bg = parseColor(spec.bg);
        if (bg.alpha < 1) {
          errors.push(`${p.id} ${mode} surface-${name}: bg must be opaque (a translucent fill depends on what is behind it)`);
          continue;
        }
        pairCount += SURFACE_INKS.length + 1;
        for (const role of SURFACE_INKS) {
          const fg = over(parseColor(spec[role]), bg.rgb);
          const s2 = scorePair(fg, bg.rgb, "content");
          if (!s2.passes) errors.push(`${p.id} ${mode} surface-${name}: ${role} ${spec[role]} on ${spec.bg} fails: ${s2.ratio}:1, Lc ${s2.lc}`);
        }
        const edge = over(parseColor(spec.edge), bg.rgb);
        const er = Math.round(wcagRatio(edge, bg.rgb) * 100) / 100;
        if (er < 3) errors.push(`${p.id} ${mode} surface-${name}: edge ${spec.edge} on ${spec.bg} is ${er}:1, needs 3:1`);
        parseColor(spec.hairline);
      } catch (e) {
        errors.push(`${p.id} ${mode} surface-${name}: ${(e as Error).message}`);
      }
    }
  }

  // 4c. Washes: the hover and pressed veils. Text sits on a hovered row, so every ink
  // must still clear the floor over each veil on every surface a veil may sit on.
  for (const mode of MODES) {
    const set = p.washes?.[mode];
    if (!set || set.length !== 2) {
      errors.push(`${p.id} ${mode}: washes must define a hover veil and a pressed veil`);
      continue;
    }
    set.forEach((raw, i) => {
      const label = `${p.id} ${mode} wash-${i + 1} (${raw})`;
      try {
        const w = parseColor(raw);
        if (!(w.alpha > 0 && w.alpha < 1)) {
          errors.push(`${label}: a wash must be translucent (0 < alpha < 1), or it is a surface`);
          return;
        }
        for (const name of WASH_SURFACES) {
          const spec = p.surfaces[mode][name];
          const ground = over(w, parseColor(spec.bg).rgb);
          pairCount += SURFACE_INKS.length;
          for (const role of SURFACE_INKS) {
            const fg = over(parseColor(spec[role]), ground);
            const s3 = scorePair(fg, ground, "content");
            if (!s3.passes) errors.push(`${label} over surface-${name}: ${role} ${spec[role]} fails: ${s3.ratio}:1, Lc ${s3.lc}`);
          }
        }
      } catch (e) {
        errors.push(`${label}: ${(e as Error).message}`);
      }
    });
  }

  if (p.id === "classic") classicFailures.push(...failing);
  for (const k of p.knownFailures) {
    const [mode, rest] = k.split(":");
    const [fg, bg] = (rest ?? "").split("/");
    if (!TEXT_PAIRS.some((t) => t.fg === fg && t.bg === bg) || !MODES.includes(mode as "light")) {
      errors.push(`${p.id}: knownFailures entry "${k}" is not a pair in pairs.ts`);
    }
  }
}

// 5. The pre-hydration script.
function runThemeScript(stored: string | null, prefersDark = false) {
  const attrs = new Map<string, string>();
  const classes = new Set<string>();
  const root = {
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c) },
    setAttribute: (k: string, v: string) => attrs.set(k, v),
    removeAttribute: (k: string) => attrs.delete(k),
  };
  vm.runInNewContext(THEME_SCRIPT, {
    window: {
      localStorage: { getItem: () => stored },
      matchMedia: () => ({ matches: prefersDark }),
    },
    document: { documentElement: root },
  });
  return { palette: attrs.get("data-palette") ?? null, dark: classes.has("dark"), theme: attrs.get("data-theme") };
}
const cache = (ui: unknown) => JSON.stringify({ state: { ui }, version: 1 });
const otherId = PALETTES.find((p) => p.id !== DEFAULT_PALETTE_ID)?.id;
const scriptCases: Array<[string, string | null, boolean, string | null, boolean]> = [
  ["no cache", null, false, null, false],
  ["corrupt cache", "{not json", false, null, false],
  ["default id sets no attribute", cache({ palette: DEFAULT_PALETTE_ID }), false, null, false],
  ["unknown id falls back to default", cache({ palette: "does-not-exist" }), false, null, false],
  ["non-string id falls back to default", cache({ palette: 7 }), false, null, false],
  ["dark theme is independent of palette", cache({ theme: "dark" }), false, null, true],
  ["system theme follows the OS", cache({ theme: "system" }), true, null, true],
];
if (otherId) {
  scriptCases.push(["a registered palette is applied", cache({ palette: otherId }), false, otherId, false]);
  scriptCases.push(["palette and dark together", cache({ palette: otherId, theme: "dark" }), false, otherId, true]);
}
for (const [name, stored, prefersDark, wantPalette, wantDark] of scriptCases) {
  const got = runThemeScript(stored, prefersDark);
  if (got.palette !== wantPalette || got.dark !== wantDark) {
    errors.push(`pre-hydration script, ${name}: got palette=${got.palette} dark=${got.dark}, want palette=${wantPalette} dark=${wantDark}`);
  }
}

// 6. Solid fills use the fill tokens.
const FILL_SCAN = ["app", "components", "extensions", "lib"];
const TEXT_TOKEN_BG = /(?<![\w-])((?:[\w[\]=\"'&>*.,()-]+:)*)(bg|from|via|to)-(primary|destructive)(?![\w-])/g;
const TEXT_TOKEN_MIX = /color-mix\((?:[^()]|\([^()]*\))*?var\(--(primary|destructive)\)/g;
function walkSources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walkSources(full, out);
    else if (/\.(tsx|ts)$/.test(full)) out.push(full);
  }
  return out;
}
for (const root of FILL_SCAN) {
  for (const file of walkSources(resolve(process.cwd(), root))) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const m of line.matchAll(TEXT_TOKEN_BG)) {
        errors.push(`${file.replace(process.cwd() + "/", "")}:${i + 1} ${m[0]} paints a background with the text token; use ${m[2]}-${m[3]}-fill`);
      }
      for (const m of line.matchAll(TEXT_TOKEN_MIX)) {
        errors.push(`${file.replace(process.cwd() + "/", "")}:${i + 1} color-mix with var(--${m[1]}) paints a background with the text token; use var(--${m[1]}-fill)`);
      }
    });
  }
}

if (WRITE_KNOWN) {
  const file = resolve(process.cwd(), "lib/design/palettes/classic.ts");
  const src = readFileSync(file, "utf8");
  const body = classicFailures.length
    ? "[\n" + classicFailures.map((k) => `    ${JSON.stringify(k)},`).join("\n") + "\n  ]"
    : "[]";
  const next = src.replace(/knownFailures: \[[\s\S]*?\],\n\};/, `knownFailures: ${body},\n};`);
  writeFileSync(file, next);
  console.log(`✓ palettes: wrote ${classicFailures.length} known Classic failures to ${file}`);
  process.exit(0);
}

if (errors.length) {
  console.error(`✗ palettes: ${errors.length} problem(s)\n`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
const known = PALETTES.reduce((n, p) => n + p.knownFailures.length, 0);
console.log(
  `✓ palettes: ${PALETTES.length} palette(s), ${pairCount} pair checks, ${known} known Classic failure(s) on the ratchet`,
);
