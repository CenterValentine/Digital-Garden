#!/usr/bin/env node
/**
 * Builds the Mac app icon from the Thinketh neuron tree.
 *
 *   node desktop/scripts/make-icon.mjs     (from the repo root or desktop/)
 *
 * Source: public/images/logo-tree-night.png, the drawing the home page header
 * shows (components/home/m44-markup.ts, with logo-tree-day.png), so the Dock and
 * the site show the same mark. Not logo-neuron-tree.png: that is an older, coarser
 * drawing of the same tree (the mobile icon used it until the thinketh rebrand).
 *
 * The night drawing is light linework on an opaque near-black ground, and its
 * roots run off the bottom edge. Pasted as a rectangle, that edge would show as a
 * hard cut, so the ground is keyed out by brightness (dark → transparent) and the
 * edges are feathered. The tile then takes the same near-black ground, so the
 * icon reads as the header's night mark.
 *
 * macOS does not mask icons the way iOS does, so the ground is drawn as the
 * rounded-square tile on Apple's icon grid (824 px body on a 1024 canvas, with a
 * drop shadow) and the corners stay transparent.
 *
 * Writes:
 *   desktop/build/icon.icns  electron-builder picks it up from buildResources
 *   desktop/build/icon.png   1024 px, the Dock icon for `npm run dev`
 *
 * Uses the repo root's sharp (already a dependency of the web app) and macOS's
 * iconutil, so the desktop package needs no new dependencies. Rerun it when the
 * logo changes and commit both outputs.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktopDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(desktopDir, "..");
const sharp = createRequire(join(repoRoot, "package.json"))("sharp");

const CANVAS = 1024;
const TILE = 824; // Apple's macOS icon grid: 100 px margin each side
const TILE_RADIUS = 185;
const TREE_SHARE = 0.86; // of the tile
// logo-tree-night.png's ground, sampled from its corners. The tile is the same
// flat colour, as in the header. (A gradient this close to black bands into
// visible rings at 8 bits.)
const DRAWING_GROUND = [12, 16, 15];
const TILE_FILL = "#0c100f";
const FEATHER = 0.04; // share of the drawing's width/height faded at its edges
const NOISE_FLOOR = 0.07; // alpha below this (just above the ground) is noise

const tileXY = (CANVAS - TILE) / 2;
const groundSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}">
  <defs>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect x="${tileXY}" y="${tileXY}" width="${TILE}" height="${TILE}" rx="${TILE_RADIUS}" fill="${TILE_FILL}" filter="url(#shadow)"/>
  <!-- A faint rim, so the near-black tile keeps its edge on a dark Dock. -->
  <rect x="${tileXY + 2}" y="${tileXY + 2}" width="${TILE - 4}" height="${TILE - 4}" rx="${TILE_RADIUS - 2}" fill="none" stroke="#ffffff" stroke-opacity="0.14" stroke-width="4"/>
</svg>`;

/**
 * The night drawing with its ground removed and its edges feathered.
 *
 * Color-to-alpha against the drawing's own ground: each pixel is read as the
 * linework laid over DRAWING_GROUND at some opacity, and both are recovered
 * (alpha = how far it rises above the ground; colour = the ground un-blended out).
 * Composited back onto that ground it is the original pixel, so soft pencil edges
 * keep their weight. A plain brightness key would leave half-transparent pixels
 * dark, and they would darken the tile behind the canopy.
 */
async function keyedTree(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const out = Buffer.alloc(width * height * 4);
  const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  const fx = width * FEATHER;
  const fy = height * FEATHER;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      let alpha = 0;
      for (let c = 0; c < 3; c++) {
        const g = DRAWING_GROUND[c];
        alpha = Math.max(alpha, Math.max(0, data[i * 3 + c] - g) / (255 - g));
      }
      // Paper/scan noise sits just above the ground; render()'s alpha lift would
      // turn it into a haze of specks, so it stays fully transparent.
      alpha = Math.max(0, (alpha - NOISE_FLOOR) / (1 - NOISE_FLOOR));
      for (let c = 0; c < 3; c++) {
        const g = DRAWING_GROUND[c];
        out[i * 4 + c] = alpha > 0 ? Math.min(255, Math.round(g + (data[i * 3 + c] - g) / alpha)) : 0;
      }
      const edge = smooth(Math.min(x, width - 1 - x) / fx) * smooth(Math.min(y, height - 1 - y) / fy);
      out[i * 4 + 3] = Math.round(255 * alpha * edge);
    }
  }
  return sharp(out, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

// The drawing at full resolution, ground removed, padded square.
const keyed = await keyedTree(join(repoRoot, "public/images/logo-tree-night.png"));
const trimmed = await sharp(keyed).trim().toBuffer({ resolveWithObject: true });
const side = Math.max(trimmed.info.width, trimmed.info.height);
const tree = await sharp(trimmed.data)
  .resize(side, side, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toBuffer();
const groundPng = await sharp(Buffer.from(groundSvg)).png().toBuffer();

/**
 * How hard each size's linework is pushed after it is shrunk. Shrinking blends
 * each 2–4 px pencil line with the black around it, so at Dock size (64–128 px)
 * the tree goes to a dim grey. Lifting alpha AFTER the resize (a → a^gamma)
 * restores the lines' strength at that size; smaller sizes need more. The colour
 * is also moved toward a warm white for contrast against the near-black tile.
 */
function emphasis(size) {
  const gamma = size >= 1024 ? 0.8 : size >= 512 ? 0.7 : size >= 256 ? 0.6 : size >= 128 ? 0.5 : 0.45;
  return { gamma, lift: 0.4 };
}
const CREAM = [246, 239, 224];

/** One icon size, rendered from the full-resolution drawing, not from a master. */
async function render(size) {
  const treePx = Math.round((size * TILE * TREE_SHARE) / CANVAS);
  const { data, info } = await sharp(tree)
    .resize(treePx, treePx, { kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { gamma, lift } = emphasis(size);
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) data[i + c] = Math.round(data[i + c] + (CREAM[c] - data[i + c]) * lift);
    data[i + 3] = Math.round(255 * Math.pow(data[i + 3] / 255, gamma));
  }
  const layer = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
  const offset = Math.round((size - treePx) / 2);
  const ground = await sharp(groundPng).resize(size, size, { kernel: "lanczos3" }).png().toBuffer();
  return sharp(ground).composite([{ input: layer, left: offset, top: offset }]).png().toBuffer();
}

// iconutil's required set: 16–512 at 1x and 2x.
const work = mkdtempSync(join(tmpdir(), "dg-icon-"));
const iconset = join(work, "icon.iconset");
mkdirSync(iconset);
try {
  for (const base of [16, 32, 128, 256, 512]) {
    writeFileSync(join(iconset, `icon_${base}x${base}.png`), await render(base));
    writeFileSync(join(iconset, `icon_${base}x${base}@2x.png`), await render(base * 2));
  }
  execFileSync("iconutil", ["-c", "icns", iconset, "-o", join(desktopDir, "build/icon.icns")]);
  writeFileSync(join(desktopDir, "build/icon.png"), await render(CANVAS));
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log("wrote desktop/build/icon.icns and desktop/build/icon.png");
