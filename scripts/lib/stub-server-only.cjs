/**
 * Preload for tsx smoke scripts that exercise real server modules.
 * `import "server-only"` is a Next.js build-time marker (the package isn't a
 * direct dependency); outside Next it has nothing to guard. This resolves it
 * to an empty module.
 *
 *   npx tsx --require ./scripts/lib/stub-server-only.cjs scripts/<smoke>.ts
 */
const Module = require("node:module");
const path = require("node:path");

const EMPTY = path.join(__dirname, "empty-module.cjs");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "server-only") return EMPTY;
  return resolve.call(this, request, ...rest);
};
