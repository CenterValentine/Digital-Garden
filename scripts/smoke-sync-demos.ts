/**
 * Live smoke for Live Demos in Finder (LIVE-DEMOS-PLAN §14.4), over the sync
 * API exactly as the Finder extension calls it. Builds a throwaway demo,
 * sends Finder creates and renames, checks what each became, and deletes
 * everything it made. LOCAL ONLY.
 *
 *   DATABASE_URL=<local> SYNC_SMOKE_URL=http://localhost:3016 SYNC_SMOKE_TOKEN=<garden:sync token> \
 *     node --import tsx --import ./scripts/lib/stub-server-only.mjs scripts/smoke-sync-demos.ts
 *
 * Pass DATABASE_URL alone (never load .env.local wholesale: it also names production).
 */

import { prisma } from "../lib/database/client";

const base = process.env.SYNC_SMOKE_URL ?? "http://localhost:3015";
const token = process.env.SYNC_SMOKE_TOKEN ?? "";
const dbHost = (() => {
  try {
    return new URL(process.env.DATABASE_URL ?? "").hostname;
  } catch {
    return "";
  }
})();
if (!["localhost", "127.0.0.1"].includes(dbHost) || !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base) || !token) {
  console.error("smoke-sync-demos — refusing: local database, local server and SYNC_SMOKE_TOKEN required");
  process.exit(1);
}

let passes = 0;
let failures = 0;
function check(ok: boolean, label: string, detail?: unknown) {
  if (ok) passes += 1;
  else failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `  [${JSON.stringify(detail)?.slice(0, 300)}]`}`);
}

interface Reply {
  item?: { id: string; parentId: string; name: string; isFolder: boolean; contentType: string };
  error?: string;
  message?: string;
}

async function create(parentId: string, kind: "folder" | "file", name: string, body?: Uint8Array | string, type?: string) {
  const res = await fetch(`${base}/api/sync/items?parentId=${encodeURIComponent(parentId)}&kind=${kind}&name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, ...(type ? { "x-file-type": type } : {}) },
    body: body as BodyInit | undefined,
  });
  return { status: res.status, reply: (await res.json().catch(() => ({}))) as Reply };
}

async function rename(id: string, name: string) {
  const res = await fetch(`${base}/api/sync/items/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ name }),
  });
  return { status: res.status, reply: (await res.json().catch(() => ({}))) as Reply };
}

const excluded = (r: { status: number; reply: Reply }) => r.status === 400 && (r.reply.message === "excluded" || r.reply.error === "excluded" || JSON.stringify(r.reply).includes("excluded"));

async function typeOf(id: string | undefined) {
  if (!id) return null;
  return prisma.contentNode.findUnique({ where: { id }, select: { contentType: true, codePayload: { select: { language: true } } } });
}

async function main() {
  const tokenRow = await prisma.mcpToken.findFirst({ where: { tokenPrefix: token.slice(0, 12) }, select: { userId: true } });
  if (!tokenRow) throw new Error("token not found in this database");
  const ownerId = tokenRow.userId;
  const stamp = Date.now();
  const holder = await prisma.contentNode.create({
    data: { ownerId, title: `Sync demo smoke ${stamp}`, slug: `sync-demo-smoke-${stamp}`, contentType: "folder", folderPayload: { create: { viewMode: "list", viewPrefs: {} } } },
    select: { id: true },
  });
  const demo = await prisma.contentNode.create({
    data: {
      ownerId,
      title: "Finder Demo",
      slug: `finder-demo-${stamp}`,
      contentType: "demo",
      parentId: holder.id,
      demoPayload: { create: { slug: `finder-demo-${stamp.toString(36)}`, status: "draft" } },
    },
    select: { id: true },
  });

  try {
    // Code items, files, folders
    const css = await create(demo.id, "folder", "css");
    check(css.status === 200 && css.reply.item?.parentId === demo.id, "folder inside a demo, held directly (no :contents)", css);
    const site = await create(css.reply.item?.id ?? "", "file", "site.css", "body { color: teal; }", "text/css");
    const siteType = await typeOf(site.reply.item?.id);
    check(siteType?.contentType === "code" && siteType.codePayload?.language === "css", "a .css from Finder becomes a code item (css)", { site, siteType });
    const page = await create(demo.id, "file", "about.html", "<h1>About</h1>", "text/html");
    check((await typeOf(page.reply.item?.id))?.contentType === "html", "a .html from Finder becomes a page item");
    const png = await create(demo.id, "file", "logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]), "image/png");
    check((await typeOf(png.reply.item?.id))?.contentType === "file", "an image stays a file item");
    const bad = await create(demo.id, "file", "weird.js", new Uint8Array([0xff, 0xfe, 0x00, 0x41]), "text/javascript");
    check((await typeOf(bad.reply.item?.id))?.contentType === "file", "invalid UTF-8 stays a file item (nothing corrupted)");

    // The floor, anywhere
    check(excluded(await create(demo.id, "folder", "node_modules")), "floor: node_modules stays on the Mac (in a demo)");
    check(excluded(await create(holder.id, "folder", "node_modules")), "floor: node_modules stays on the Mac (outside a demo too)");
    check(excluded(await create(demo.id, "file", ".env", "KEY=1")), "dotfiles: .env stays on the Mac");

    // .dgignore
    const ig = await create(demo.id, "file", ".dgignore", "dist/\n*.log\n!node_modules\n", "text/plain");
    check(ig.status === 200 && (await typeOf(ig.reply.item?.id))?.contentType === "code", ".dgignore inside a demo syncs as a code item", ig);
    check(excluded(await create(demo.id, "folder", "dist")), ".dgignore: dist/ stays on the Mac");
    check(excluded(await create(css.reply.item?.id ?? "", "file", "debug.log", "x", "text/plain")), ".dgignore: *.log stays on the Mac, in subfolders too");
    check(excluded(await create(demo.id, "folder", "node_modules")), ".dgignore: !node_modules can't un-ignore the floor");
    check(excluded(await create(holder.id, "file", ".dgignore", "x")), ".dgignore outside a demo stays on the Mac");

    // Renames can't sidestep the floor
    const renamed = await rename(css.reply.item?.id ?? "", "node_modules");
    check(renamed.status === 400, "rename: a folder can't be renamed to node_modules", renamed);

    // The feed shows the demo as a plain folder
    const res = await fetch(`${base}/api/sync/changes`, { headers: { authorization: `Bearer ${token}` } });
    const feed = (await res.json()) as { items?: Array<{ id: string; isFolder: boolean; contentType: string; name: string }>; cursor?: string };
    let demoItem = feed.items?.find((i) => i.id === demo.id);
    let cursor = feed.cursor;
    for (let page = 0; !demoItem && cursor && page < 50; page += 1) {
      const next = (await (await fetch(`${base}/api/sync/changes?cursor=${encodeURIComponent(cursor)}`, { headers: { authorization: `Bearer ${token}` } })).json()) as typeof feed;
      demoItem = next.items?.find((i) => i.id === demo.id);
      cursor = next.items?.length ? next.cursor : undefined;
    }
    check(demoItem?.isFolder === true && demoItem.contentType === "folder" && demoItem.name === "Finder Demo", "feed: the demo reaches the Mac as a plain folder", demoItem);
  } finally {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`
      WITH RECURSIVE sub AS (SELECT id FROM "ContentNode" WHERE id = ${holder.id}::uuid UNION SELECT c.id FROM "ContentNode" c JOIN sub s ON c."parentId" = s.id)
      SELECT id FROM sub`;
    const ids = rows.map((r) => r.id);
    await prisma.contentNode.updateMany({ where: { id: { in: ids } }, data: { parentId: null } });
    await prisma.contentNode.deleteMany({ where: { id: { in: ids } } });
    await prisma.$disconnect();
  }
  console.log(`\n${passes}/${passes + failures} passed${failures ? ` — ${failures} FAILED` : ""}`);
  process.exit(failures ? 1 : 0);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
