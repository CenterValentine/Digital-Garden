#!/usr/bin/env node
/**
 * Builds the Mac app icon from the Thinketh neuron tree.
 *
 *   node desktop/scripts/make-icon.mjs     (from the repo root or desktop/)
 *
 * Source: public/images/logo-neuron-tree.png, the committed brand art the mobile
 * app icon (mobile/assets/icon.png, PR #170) is built from, so the phone and the
 * Mac show the same mark and neither is a one-off export that drifts.
 *
 * Same recipe as the mobile icon (trim the transparent padding, scale the tree to
 * 82% of the ground, deep-slate radial ground so the white linework reads), with
 * one Mac difference: macOS does not mask icons the way iOS does, so the ground is
 * drawn as the rounded-square tile on Apple's icon grid (824 px body on a 1024
 * canvas, with a drop shadow) and the corners stay transparent.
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
const TREE_SHARE = 0.82; // of the tile, as the mobile icon uses 82% of its canvas
// The mobile icon's ground, sampled from mobile/assets/icon.png (centre → edge).
const GROUND_CENTER = "#1a2430";
const GROUND_EDGE = "#0d131a";

const tileXY = (CANVAS - TILE) / 2;
const groundSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}">
  <defs>
    <radialGradient id="ground" cx="0.5" cy="0.45" r="0.75">
      <stop offset="0" stop-color="${GROUND_CENTER}"/>
      <stop offset="1" stop-color="${GROUND_EDGE}"/>
    </radialGradient>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%">
      <feDropShadow dx="0" dy="10" stdDeviation="14" flood-color="#000" flood-opacity="0.35"/>
    </filter>
  </defs>
  <rect x="${tileXY}" y="${tileXY}" width="${TILE}" height="${TILE}" rx="${TILE_RADIUS}" fill="url(#ground)" filter="url(#shadow)"/>
  <!-- A faint rim, so the near-black tile keeps its edge on a dark Dock. -->
  <rect x="${tileXY + 2}" y="${tileXY + 2}" width="${TILE - 4}" height="${TILE - 4}" rx="${TILE_RADIUS - 2}" fill="none" stroke="#ffffff" stroke-opacity="0.14" stroke-width="4"/>
</svg>`;

const treeSide = Math.round(TILE * TREE_SHARE);
const tree = await sharp(join(repoRoot, "public/images/logo-neuron-tree.png"))
  .trim()
  .resize(treeSide, treeSide, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png()
  .toBuffer();

const master = await sharp(Buffer.from(groundSvg))
  .composite([{ input: tree, left: (CANVAS - treeSide) / 2, top: (CANVAS - treeSide) / 2 }])
  .png()
  .toBuffer();

const render = (size) => sharp(master).resize(size, size, { kernel: "lanczos3" }).png().toBuffer();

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
  writeFileSync(join(desktopDir, "build/icon.png"), master);
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log("wrote desktop/build/icon.icns and desktop/build/icon.png");
