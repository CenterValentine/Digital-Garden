/**
 * Preload for tsx smoke scripts that exercise real server modules.
 * `import "server-only"` is a Next.js build-time marker (the package isn't a
 * direct dependency); outside Next it has nothing to guard. This resolves it
 * to an empty module.
 *
 *   npx tsx --import ./scripts/lib/stub-server-only.mjs scripts/<smoke>.ts
 */
import Module from "node:module";
import { fileURLToPath } from "node:url";

const EMPTY = fileURLToPath(new URL("./empty-module.cjs", import.meta.url));
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "server-only") return EMPTY;
  return resolve.call(this, request, ...rest);
};
