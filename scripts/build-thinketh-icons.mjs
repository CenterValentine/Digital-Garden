/**
 * Regenerate the app's icons from the two thinketh sources
 * (THINKETH-REBRAND-PLAN.md D5). Run: `node scripts/build-thinketh-icons.mjs`.
 *
 *   public/images/thinketh/mark.svg           → favicon-16/32, favicon.ico (16/32/48), app/icon.svg
 *   public/images/thinketh/logo-tree-night-cut.png → apple-touch-icon (180), android-chrome 192/512,
 *                                                    mobile/assets/icon.png (1024, no alpha channel)
 *
 * The drawn tree turns to noise below ~64px, so the small sizes use the
 * simplified mark. Large icons are the tree on the brand's dark ground,
 * opaque (iOS ignores transparency).
 */
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = process.cwd();
const MARK = path.join(ROOT, "public/images/thinketh/mark.svg");
const TREE = path.join(ROOT, "public/images/thinketh/logo-tree-night-cut.png");
const BG = { r: 10, g: 9, b: 8, alpha: 1 };

async function markPng(size) {
  return sharp(readFileSync(MARK), { density: Math.ceil((72 * size) / 32) * 2 })
    .resize(size, size)
    .png()
    .toBuffer();
}

async function treeIcon(size) {
  const inner = Math.round(size * 0.78);
  const tree = await sharp(TREE).resize(inner, inner, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer();
  return sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: tree, gravity: "center" }])
    .flatten({ background: BG })
    .png()
    .toBuffer();
}

/** A minimal ICO container holding PNG images (supported everywhere since Vista). */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

const out = (p, data) => {
  writeFileSync(path.join(ROOT, p), data);
  console.log(`  wrote ${p} (${data.length} bytes)`);
};

out("public/favicon-16x16.png", await markPng(16));
out("public/favicon-32x32.png", await markPng(32));
out("public/favicon.ico", ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, data: await markPng(size) })))));
out("public/apple-touch-icon.png", await treeIcon(180));
out("public/android-chrome-192x192.png", await treeIcon(192));
out("public/android-chrome-512x512.png", await treeIcon(512));
// App Store validation rejects an icon that carries an alpha channel at all.
out("mobile/assets/icon.png", await sharp(await treeIcon(1024)).removeAlpha().png().toBuffer());
copyFileSync(MARK, path.join(ROOT, "app/icon.svg"));
console.log("  wrote app/icon.svg");
