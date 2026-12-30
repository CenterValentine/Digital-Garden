/**
 * The cleaner for theme CSS (PUBLISHED-THEMES-PLAN §6). The style sheet is
 * parsed and REBUILT from what is allowed, so anything this file doesn't
 * recognize never reaches a visitor. A theme may come from an AI repeating
 * something it read elsewhere, so safety can't depend on who wrote it.
 *
 * It runs when a draft is saved, when it is published, and again when the page
 * is shown. `pnpm publishing:theme:check` attacks it.
 */
import postcss, { type AtRule, type ChildNode, type Declaration, type Root, type Rule } from "postcss";
import selectorParser from "postcss-selector-parser";
import valueParser from "postcss-value-parser";
import { LIMITS } from "./contract";
import type { ThemeNote } from "./resolve";

/** Bump when a rule changes, so cached results are cleaned again. */
export const CLEANER_VERSION = 2;

/** Theme CSS can't reach designed blocks, the credit or the preview label. */
const PROTECTED = ":not([data-block-type],[data-block-type] *,.th-colophon,.th-colophon *,.pub-preview-label)";

/** Three classes, so an author's rule beats the starting theme's own. */
export const THEME_SCOPE = ".public-route.public-route.public-route";

const AT_RULES = new Set(["media", "supports", "container", "keyframes"]);

/**
 * Functions a value may call. An allowlist, because CSS keeps gaining new ways
 * to name a file (image-set, cross-fade, src) that a blocklist would miss.
 */
const FUNCTIONS = new Set(
  (
    "var calc min max clamp env url rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark " +
    "linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient " +
    "translate translatex translatey translatez translate3d scale scalex scaley scalez scale3d rotate rotatex rotatey rotatez rotate3d " +
    "skew skewx skewy matrix matrix3d perspective cubic-bezier steps linear drop-shadow blur brightness contrast saturate sepia " +
    "grayscale hue-rotate invert opacity path circle ellipse inset polygon rect xywh attr counter counters fit-content minmax repeat view scroll"
  ).split(" "),
);

const BANNED_PROPERTIES = new Set(["all", "behavior", "-moz-binding"]);
const POSITIONS = new Set(["static", "relative", "absolute", "inherit", "initial", "unset", "revert"]);
const OWN_IMAGE = /^\/theme-media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Properties whose change can read as a flash. */
const FLASHY = /^(opacity|visibility|color|background(-color)?|filter|fill|border(-color)?)$/;

interface Options {
  /** Prefix for every selector. Empty for the sealed background frame, which is its own page. */
  scope?: string;
  /** Name shown in notes. */
  part?: string;
  /**
   * The sealed background frame: nothing in it can cover the page or be
   * clicked, so it may position things however it likes.
   */
  sealed?: boolean;
}

export interface CleanedCss {
  css: string;
  notes: ThemeNote[];
}

const stripStrings = (value: string) => value.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""');

/** Null when the value is acceptable, else why it isn't. */
export function valueProblem(prop: string, value: string): string | null {
  if (value.length > 4000) return "the value is too long";
  if (value.includes("<")) return 'a "<" isn\'t allowed';
  // Escapes can spell anything, so outside quoted text there are none.
  const bare = stripStrings(value);
  if (bare.includes("\\")) return "backslashes are only allowed inside quoted text";
  // What is left after the quoted text: no braces, comments or an unclosed quote.
  if (/[{}"']|\/\*/.test(bare.replace(/""/g, ""))) return "the value can't be read";
  if (prop !== "content" && value.includes("\\")) return "backslashes are only allowed in content";

  let problem: string | null = null;
  valueParser(value).walk((node) => {
    if (problem || node.type !== "function") return;
    const name = node.value.toLowerCase();
    if (name === "") return; // Parentheses inside calc().
    if (!FUNCTIONS.has(name)) {
      problem = `${node.value}() isn't available in a theme`;
      return;
    }
    if (name === "url") {
      const target = node.nodes.length === 1 ? node.nodes[0].value : "";
      if (!OWN_IMAGE.test(target)) problem = "url() accepts only images uploaded to this site";
    }
  });
  return problem;
}

function cleanDeclaration(node: Declaration, notes: ThemeNote[], part: string, sealed: boolean): string | null {
  const prop = node.prop.startsWith("--") ? node.prop : node.prop.toLowerCase();
  const drop = (why: string) => {
    notes.push({ level: "removed", part, message: `${prop}: ${why}.` });
    return null;
  };
  if (!/^(--[A-Za-z0-9_-]+|-?[a-z][a-z-]*)$/.test(prop)) return drop("not a property name");
  if (BANNED_PROPERTIES.has(prop)) return drop("isn't available in a theme");
  const value = node.value.trim();
  const problem = valueProblem(prop, value);
  if (problem) return drop(problem);
  const lower = value.toLowerCase();
  if (prop === "position" && !POSITIONS.has(lower) && !(sealed && /^(fixed|sticky)$/.test(lower))) {
    return drop("a theme can't pin things over the page");
  }
  if (prop === "z-index") {
    const level = Number(lower);
    if (!Number.isInteger(level)) return drop("needs a plain number");
    return `z-index:${Math.max(-1, Math.min(10, level))}`;
  }
  // !important is left out: the page's own focus and reduced-motion rules must win.
  return `${prop}:${value}`;
}

/** One selector, moved inside the page and kept off protected parts. */
function scopeSelector(selector: string, scope: string): string | null {
  if (/[\\<{}]|\/\*/.test(stripStrings(selector))) return null;
  let out = "";
  try {
    selectorParser((root) => {
      const first = root.first;
      if (!first) return;
      if (first.some((node) => node.type === "nesting")) return;

      const parts = first.nodes.slice();
      // `:root`, `html`, `body` and `.public-route` all mean the page; `.dark` picks the mode.
      let dark = false;
      const isPage = (node: selectorParser.Node) =>
        (node.type === "pseudo" && node.value === ":root") ||
        (node.type === "tag" && /^(html|body)$/i.test(node.value)) ||
        (node.type === "class" && node.value === "public-route");
      let index = 0;
      let consumed = false;
      while (index < parts.length) {
        const node = parts[index];
        if (node.type === "class" && node.value === "dark") dark = true;
        else if (isPage(node)) consumed = true;
        else if (node.type === "combinator" && node.value.trim() === "" && (dark || consumed)) {
          // The space after `.dark` or `body`.
        } else break;
        index += 1;
      }
      const rest = parts.slice(index);
      const prefix = `${dark ? ".dark " : ""}${scope}`;

      // The subject is the last compound; the guard goes before any pseudo-element.
      let start = 0;
      rest.forEach((node, i) => {
        if (node.type === "combinator") start = i + 1;
      });
      const pseudoElement = rest.findIndex(
        (node, i) => i >= start && node.type === "pseudo" && /^::|^:(before|after|first-line|first-letter)$/.test(node.value),
      );
      const cut = pseudoElement === -1 ? rest.length : pseudoElement;
      const text = (nodes: selectorParser.Node[]) => nodes.map((node) => node.toString()).join("");

      if (rest.length === 0) {
        out = scope ? prefix : "";
        return;
      }
      if (!scope) {
        out = `${dark ? ".dark " : ""}${text(rest).trim()}`;
        return;
      }
      // Right after the page itself, `.a` means "the page, when it has .a".
      const joiner = rest[0].type === "combinator" ? "" : consumed && index > 0 && parts[index - 1].type !== "combinator" ? "" : " ";
      const head = text(rest.slice(0, cut)).replace(/^\s+/, "");
      const tail = text(rest.slice(cut));
      out = `${prefix}${joiner}${head}${PROTECTED}${tail}`;
    }).processSync(selector.trim());
  } catch {
    return null;
  }
  return out || null;
}

function cleanRule(rule: Rule, scope: string, notes: ThemeNote[], part: string, keyframe: boolean, sealed: boolean): string {
  let selectors: string[];
  if (keyframe) {
    selectors = rule.selectors.map((s) => s.trim().toLowerCase()).filter((s) => /^(from|to|\d{1,3}(\.\d+)?%)$/.test(s));
  } else {
    selectors = [];
    for (const selector of rule.selectors) {
      const scoped = scopeSelector(selector, scope);
      if (scoped) selectors.push(scoped);
      else notes.push({ level: "removed", part, message: `The selector "${selector.slice(0, 60)}" can't be used.` });
    }
  }
  if (selectors.length === 0) return "";
  const declarations: string[] = [];
  for (const child of rule.nodes ?? []) {
    if (child.type === "decl") {
      const cleaned = cleanDeclaration(child, notes, part, sealed);
      if (cleaned) declarations.push(cleaned);
    } else if (child.type !== "comment") {
      notes.push({ level: "removed", part, message: "Rules inside rules aren't read. Write each selector in full." });
    }
  }
  return declarations.length ? `${selectors.join(",")}{${declarations.join(";")}}` : "";
}

/** How long one cycle of each animation must last to stay under three flashes a second. */
function flashLimits(nodes: ChildNode[], limits = new Map<string, number>()): Map<string, number> {
  for (const node of nodes) {
    if (node.type !== "atrule") continue;
    if (node.name.toLowerCase() !== "keyframes") {
      flashLimits(node.nodes ?? [], limits);
      continue;
    }
    const stops = (node.nodes ?? [])
      .filter((child): child is Rule => child.type === "rule")
      .flatMap((rule) =>
        rule.selectors.map((selector) => ({
          at: selector.trim() === "from" ? 0 : selector.trim() === "to" ? 100 : parseFloat(selector),
          decls: (rule.nodes ?? []).filter((d): d is Declaration => d.type === "decl"),
        })),
      )
      .sort((a, b) => a.at - b.at);
    let changes = 0;
    const last = new Map<string, string>();
    for (const stop of stops) {
      let changed = false;
      for (const decl of stop.decls) {
        if (!FLASHY.test(decl.prop.toLowerCase())) continue;
        const before = last.get(decl.prop);
        if (before !== undefined && before !== decl.value) changed = true;
        last.set(decl.prop, decl.value);
      }
      if (changed) changes += 1;
    }
    // One flash is a change and a change back; a single fade is not one.
    if (changes >= 2) limits.set(node.params.trim(), changes / 2 / LIMITS.flashesPerSecond);
  }
  return limits;
}

const seconds = (value: string) => {
  const match = /^(\d*\.?\d+)(ms|s)$/i.exec(value.trim());
  return match ? Number(match[1]) / (match[2].toLowerCase() === "ms" ? 1000 : 1) : null;
};

/** Takes out animations that would flash. */
function dropFlashing(root: Root, notes: ThemeNote[], part: string) {
  const limits = flashLimits(root.nodes);
  if (limits.size === 0) return;
  const strictest = Math.max(...limits.values());
  root.walkDecls(/^animation(-duration)?$/i, (decl) => {
    const parsed = valueParser(decl.value).nodes;
    const words = parsed.filter((n) => n.type === "word").map((n) => n.value);
    const duration = words.map(seconds).find((s) => s !== null) ?? null;
    const named = words.find((word) => limits.has(word));
    const limit = named ? limits.get(named)! : decl.prop.toLowerCase() === "animation-duration" ? strictest : null;
    if (limit === null) return;
    const unknown = parsed.some((n) => n.type === "function" && n.value.toLowerCase() === "var");
    if (unknown || (duration !== null && duration < limit)) {
      notes.push({ level: "removed", part, message: "An animation that flashes more than three times a second was removed." });
      decl.remove();
    }
  });
}

export function cleanCss(input: string, { scope = THEME_SCOPE, part = "CSS", sealed = false }: Options = {}): CleanedCss {
  const notes: ThemeNote[] = [];
  if (!input.trim()) return { css: "", notes };
  if (input.length > LIMITS.cssLength) {
    return { css: "", notes: [{ level: "removed", part, message: `The CSS is over ${LIMITS.cssLength} characters.` }] };
  }
  let root: Root;
  try {
    root = postcss.parse(input);
  } catch (error) {
    const reason = error instanceof Error && "reason" in error ? String((error as { reason: unknown }).reason) : "it can't be read";
    return { css: "", notes: [{ level: "removed", part, message: `The CSS wasn't applied: ${reason}.` }] };
  }
  dropFlashing(root, notes, part);

  const walk = (nodes: ChildNode[], keyframe: boolean, depth: number): string =>
    nodes
      .map((node) => {
        if (node.type === "rule") return cleanRule(node, scope, notes, part, keyframe, sealed);
        if (node.type === "atrule") return atRule(node, depth);
        if (node.type === "decl") {
          notes.push({ level: "removed", part, message: `${node.prop}: needs a selector around it.` });
        }
        return "";
      })
      .join("");

  const atRule = (node: AtRule, depth: number): string => {
    const name = node.name.toLowerCase();
    const params = node.params.trim();
    if (!AT_RULES.has(name) || depth > 3 || !node.nodes) {
      notes.push({ level: "removed", part, message: `@${node.name} isn't available in a theme.` });
      return "";
    }
    if (/[\\{};]|<[/!]|url\s*\(|\/\*/i.test(params)) {
      notes.push({ level: "removed", part, message: `@${name} has a condition that can't be used.` });
      return "";
    }
    if (name === "keyframes") {
      if (!/^[A-Za-z_][\w-]*$/.test(params)) return "";
      return `@keyframes ${params}{${walk(node.nodes, true, depth + 1)}}`;
    }
    const inner = walk(node.nodes, false, depth + 1);
    return inner ? `@${name} ${params}{${inner}}` : "";
  };

  return { css: walk(root.nodes, false, 0), notes };
}

/** A gradient for a background layer. Null when it isn't one. */
export function cleanGradient(value: string): string | null {
  const trimmed = value.trim();
  if (!/^(repeating-)?(linear|radial|conic)-gradient\(/i.test(trimmed)) return null;
  return valueProblem("background-image", trimmed) || /[;]/.test(stripStrings(trimmed)) ? null : trimmed;
}
