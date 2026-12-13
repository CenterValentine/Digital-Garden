/**
 * "Format" for code and HTML items (the CodeMirror viewer's toolbar button).
 *
 * Prettier, not a hand-rolled pretty-printer: it is the formatter most of these
 * files were written against, and its standalone build runs in the browser.
 * Everything is loaded with dynamic imports so the ~1 MB of parsers is fetched
 * only when someone presses Format, never with the viewer itself.
 *
 * Pure and browser/node-neutral, so `scripts/validate-demo-tools.ts` can run it.
 */

export type FormatParser = "html" | "css" | "scss" | "less" | "babel" | "typescript" | "json" | "markdown";

/** The Prettier parser for an item, or null when there's nothing sensible to format with. */
export function formatParserFor(
  kind: "code" | "html",
  language: string | null | undefined,
  title: string,
): FormatParser | null {
  if (kind === "html") return "html";
  const lang = (language || title.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  switch (lang) {
    case "html":
    case "htm":
      return "html";
    case "css":
      return "css";
    case "scss":
      return "scss";
    case "less":
      return "less";
    case "javascript":
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return "babel";
    case "typescript":
    case "ts":
    case "tsx":
      return "typescript";
    case "json":
    case "webmanifest":
      return "json";
    case "markdown":
    case "md":
      return "markdown";
    default:
      return null;
  }
}

async function pluginsFor(parser: FormatParser) {
  const estree = () => import("prettier/plugins/estree");
  const babel = () => import("prettier/plugins/babel");
  const postcss = () => import("prettier/plugins/postcss");
  switch (parser) {
    case "html":
      // Inline <style> and <script> are formatted too, so HTML needs all three.
      return Promise.all([import("prettier/plugins/html"), postcss(), babel(), estree()]);
    case "css":
    case "scss":
    case "less":
      return Promise.all([postcss()]);
    case "babel":
    case "json":
      return Promise.all([babel(), estree()]);
    case "typescript":
      return Promise.all([import("prettier/plugins/typescript"), estree()]);
    case "markdown":
      return Promise.all([import("prettier/plugins/markdown"), babel(), estree(), postcss()]);
  }
}

/** Formats `text`; throws Prettier's own message (with line/column) on a syntax error. */
export async function formatCode(text: string, parser: FormatParser): Promise<string> {
  const [{ format }, plugins] = await Promise.all([import("prettier/standalone"), pluginsFor(parser)]);
  return format(text, { parser, plugins, printWidth: 100 });
}
