/**
 * Preload for tsx scripts that need TipTap's SERVER path as Next runs it
 * (`lib/domain/editor/extensions-server.ts` → `tiptapToMarkdown`, the content
 * barrel, …). Two tsx-only mis-loads, each fixed for its one import:
 *
 * 1. `@tiptap/extension-code-block-lowlight`'s CJS build does
 *    `__toESM(require("@tiptap/extension-code-block"), 1)`: esbuild's Node mode
 *    makes `.default` the WHOLE `module.exports`, so `CodeBlock.extend` is
 *    undefined and the import throws before any script code runs. That package
 *    alone gets exports whose prototype is the CodeBlock node.
 * 2. `@tiptap/html`'s root entry resolves to the BROWSER build under tsx
 *    (Turbopack picks the `node`/zeed-dom one), so markdown-serialize's
 *    self-verification throws and every block falls to a base64 dg-block
 *    fence — a script would read fences where production reads markdown.
 *    It resolves to `@tiptap/html/server` here.
 *
 *   npx tsx --import ./scripts/lib/tiptap-cjs-interop.mjs scripts/<script>.ts
 */
import Module from "node:module";

const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "@tiptap/html") return resolve.call(this, "@tiptap/html/server", ...rest);
  return resolve.call(this, request, ...rest);
};

const load = Module._load;
Module._load = function (request, parent, ...rest) {
  const exports = load.call(this, request, parent, ...rest);
  if (request === "@tiptap/extension-code-block" && parent?.filename?.includes("extension-code-block-lowlight") && typeof exports?.default?.extend === "function") {
    return Object.assign(Object.create(exports.default), exports);
  }
  return exports;
};
