#!/usr/bin/env node
/**
 * Builds the connector icon: the square image you upload as the garden
 * connector's logo in ChatGPT (Settings → Apps → the connector → Manage).
 *
 *   node scripts/make-connector-icon.mjs     (from the repo root)
 *
 * Source: public/images/logo-tree-night.png, the Thinketh neuron tree the home
 * page header, the Mac app icon (desktop/scripts/make-icon.mjs) and the notes
 * navbar medallion all draw. The night drawing already fills its square with a
 * near-black ground, so it needs no tile, shadow or transparency here: ChatGPT
 * draws its own rounded frame around whatever it is given, and a pre-rounded
 * icon would show a second, smaller frame inside it.
 *
 * The source is 790 x 800, so this takes the centred 790 x 790 square and
 * scales it to 512 x 512.
 *
 * Writes public/images/connector-icon.png. It is uploaded by hand in ChatGPT;
 * nothing in the app reads it yet. Rerun it when the logo changes, commit the
 * output, and upload the new file.
 *
 * Uses the repo root's sharp (already a dependency of the web app).
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const sharp = createRequire(join(repoRoot, "package.json"))("sharp");

const SOURCE = join(repoRoot, "public/images/logo-tree-night.png");
const OUTPUT = join(repoRoot, "public/images/connector-icon.png");
const SIZE = 512;

const { width, height } = await sharp(SOURCE).metadata();
const side = Math.min(width, height);

await sharp(SOURCE)
  .extract({
    left: Math.floor((width - side) / 2),
    top: Math.floor((height - side) / 2),
    width: side,
    height: side,
  })
  .resize(SIZE, SIZE, { kernel: "lanczos3" })
  .flatten({ background: "#0b0c0a" })
  .png({ compressionLevel: 9 })
  .toFile(OUTPUT);

console.log(`wrote ${OUTPUT} (${SIZE} x ${SIZE}, from the centred ${side} px square of ${width} x ${height})`);
