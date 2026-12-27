/**
 * Migrated-regions gate. A file listed in lib/design/palettes/regions.ts takes
 * every color from the active palette, so swapping the palette cannot leave
 * light text on a light ground or dark text on a dark one.
 *
 * Why a gate and not a convention: the old way (`text-gray-500 dark:text-gray-400`
 * at each call site) is exactly how IDE text ended up 16-25% palette-driven and
 * ~850 failing items per mode. A pair like that cannot know which ground it is on.
 * Roles can: a surface sets the ground and re-points the ink for everything in it.
 *
 * Banned in a migrated file (class strings, template pieces and style props):
 *   A. a `dark:` variant on any color utility (bg, text color, fill, stroke, ...).
 *   B. a palette-named color: bg-white, text-gray-500, bg-black/10, text-red-400 ...
 *   C. an arbitrary color: bg-[#1a1a1a], text-[rgb(...)].
 *   D. a token text class: text-foreground, text-muted-foreground, text-primary ...
 *      (text-ink* instead: roles are proven on every surface, tokens are not).
 *   E. a brand variable as TEXT: text-gold-primary (text-ink-brand instead).
 *   F. hex / rgb() / hsl() in a color style property, fallbacks inside var() included.
 *
 * Allowed: roles (text-ink*, surface-*, hover:text-ink*), washes (bg-wash-1/2),
 * token fills (bg-primary-fill, bg-destructive-fill), brand variables as fills,
 * `*-foreground` text on its fill, and ANY border / ring / divide / outline /
 * shadow utility (round 1). See-through is allowed: it is built from the palette.
 *
 * A genuine exception (user-chosen tag colors) carries `theme-exempt: <reason>`
 * on its line or the line above; an empty reason fails.
 *
 * Run: pnpm regions:check
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { MIGRATED_REGIONS } from "../lib/design/palettes/regions";

const HUES = "white|black|gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const BRAND = "gold|leaf|shale|neon";
const COLOR_PREFIX = "bg|fill|stroke|from|via|to|decoration|caret|accent|placeholder";
const EXEMPT_UTIL = /^(border|ring|divide|outline|shadow)(-|$)/;
const NOT_A_COLOR_TEXT = /^text-(xs|sm|base|lg|xl|\d|left|right|center|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|\[(?:\d|length|var\(--font|calc))/;
const NOT_A_COLOR_BG = /^bg-(none|cover|contain|center|top|bottom|left|right|repeat|no-repeat|fixed|local|scroll|clip-|origin-|gradient|linear|radial|conic|blend|\[(?:url|length|position))/;

const RE_HUE = new RegExp(`^(?:${COLOR_PREFIX}|text)-(?:${HUES})(?:-\\d{2,3})?(?:/.+)?$`);
const RE_ARBITRARY = new RegExp(`^(?:${COLOR_PREFIX}|text)-\\[(?:#|rgba?\\(|hsla?\\(|oklch\\(|oklab\\(|color\\()`);
const RE_TOKEN_TEXT = /^text-(?:foreground|muted-foreground|card-foreground|popover-foreground|primary|secondary|accent|destructive|muted)(?:\/.+)?$/;
const RE_BRAND_TEXT = new RegExp(`^(?:text|placeholder)-(?:${BRAND})-`);
const RE_STYLE_COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(|oklab\(/;
const COLOR_STYLE_PROPS = new Set(["color", "backgroundColor", "background", "fill", "stroke", "caretColor", "accentColor", "textDecorationColor", "stopColor", "floodColor", "lightingColor"]);
const COLOR_JSX_ATTRS = new Set(["color", "fill", "stroke", "stopColor"]);

const errors: string[] = [];
let tokens = 0;

function parseToken(raw: string): { variants: string[]; util: string } {
  const parts: string[] = [];
  let cur = "", depth = 0;
  for (const ch of raw) {
    if (ch === "[" || ch === "(") depth++;
    if (ch === "]" || ch === ")") depth--;
    if (ch === ":" && depth === 0) { parts.push(cur); cur = ""; } else cur += ch;
  }
  return { variants: parts, util: cur };
}

/** The problem with one class token, or null. */
export function checkClassToken(raw: string): string | null {
  const { variants, util } = parseToken(raw);
  if (EXEMPT_UTIL.test(util)) return null;
  const isColorBg = util.startsWith("bg-") && !NOT_A_COLOR_BG.test(util);
  const isColorText = util.startsWith("text-") && !NOT_A_COLOR_TEXT.test(util);
  const isOtherColor = /^(?:fill|stroke|from|via|to|decoration|caret|accent|placeholder)-/.test(util);
  if (!isColorBg && !isColorText && !isOtherColor) return null;
  if (variants.includes("dark")) return `"${raw}": a dark: color utility. A role already knows its ground; use text-ink*, surface-* or bg-wash-*`;
  if (RE_HUE.test(util)) return `"${raw}": a palette-named color. Use a role (text-ink*, surface-*, bg-wash-1/2) or a token fill`;
  if (RE_ARBITRARY.test(util)) return `"${raw}": an arbitrary color value. Use a role or a palette variable`;
  if (RE_BRAND_TEXT.test(util)) return `"${raw}": a brand variable as text fails contrast (gold on white is 2.3:1). Use text-ink-brand`;
  if (RE_TOKEN_TEXT.test(util)) return `"${raw}": a token text class. Use the matching role (text-ink, text-ink-muted, text-ink-accent, text-ink-danger)`;
  return null;
}

function checkFile(rel: string) {
  const full = resolve(process.cwd(), rel);
  if (!existsSync(full)) { errors.push(`${rel}: listed in MIGRATED_REGIONS but does not exist`); return; }
  const text = readFileSync(full, "utf8");
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines = text.split("\n");
  const where = (pos: number) => { const p = sf.getLineAndCharacterOfPosition(pos); return { line: p.line + 1, col: p.character + 1 }; };
  const exempt = (line: number): boolean => {
    for (const l of [lines[line - 1] ?? "", lines[line - 2] ?? ""]) {
      const m = l.match(/theme-exempt:\s*(.*?)\s*(?:\*\/|$)/);   // the reason ends at the comment's end
      if (m) {
        if (!m[1].trim()) errors.push(`${rel}:${line}: theme-exempt needs a reason`);
        return true;
      }
    }
    return false;
  };
  const report = (pos: number, msg: string) => {
    const { line, col } = where(pos);
    if (!exempt(line)) errors.push(`${rel}:${line}:${col} ${msg}`);
  };
  const scanClasses = (start: number, inner: string) => {
    for (const m of inner.matchAll(/\S+/g)) {
      tokens++;
      const bad = checkClassToken(m[0]);
      if (bad) report(start + (m.index ?? 0), bad);
    }
  };
  (function walk(n: ts.Node) {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) scanClasses(n.getStart(sf) + 1, text.slice(n.getStart(sf) + 1, n.getEnd() - 1));
    else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n)) scanClasses(n.getStart(sf) + 1, text.slice(n.getStart(sf) + 1, n.getEnd() - 2));
    else if (ts.isTemplateTail(n)) scanClasses(n.getStart(sf) + 1, text.slice(n.getStart(sf) + 1, n.getEnd() - 1));
    if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && COLOR_STYLE_PROPS.has(n.name.text)) {
      const v = text.slice(n.initializer.getStart(sf), n.initializer.getEnd());
      if (RE_STYLE_COLOR.test(v)) report(n.initializer.getStart(sf), `style ${n.name.text}: a hex/rgb color (${v.slice(0, 50)}). Use var(--ink*), var(--wash-*) or a palette variable, with no hex fallback`);
    }
    if (ts.isJsxAttribute(n) && COLOR_JSX_ATTRS.has(n.name.getText(sf)) && n.initializer && ts.isStringLiteral(n.initializer) && RE_STYLE_COLOR.test(n.initializer.text)) {
      report(n.initializer.getStart(sf), `<... ${n.name.getText(sf)}="${n.initializer.text}">: a hex/rgb color attribute`);
    }
    ts.forEachChild(n, walk);
  })(sf);
}

if (new Set(MIGRATED_REGIONS).size !== MIGRATED_REGIONS.length) errors.push("MIGRATED_REGIONS lists a file twice");
for (const f of MIGRATED_REGIONS) checkFile(f);

if (process.argv[1]?.endsWith("validate-migrated-regions.ts")) {
  if (errors.length) {
    console.error(`✗ regions: ${errors.length} problem(s) in ${MIGRATED_REGIONS.length} migrated file(s)\n`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(`✓ regions: ${MIGRATED_REGIONS.length} migrated file(s), ${tokens} class tokens checked, no dark: colors, palette-named colors, arbitrary colors or token text`);
}
