/**
 * organizing:smoke — the organizing WRITES against a real local Postgres: move,
 * reorder, undo, rename, trash, restore, and what a folder-scoped token can't do.
 * `organizing:check` pins the rules without a database; this proves the receipts
 * match what the tree holds afterwards. It makes its own user and removes it.
 *
 * Run: pnpm organizing:smoke   (local database only)
 */
import { prisma } from "@/lib/database/client";
import { withTrace } from "@/lib/core/logger";
import { McpScope } from "@/lib/domain/mcp/jurisdiction";
import type { McpPrincipal } from "@/lib/domain/mcp/auth";
import { moveItemsForAi, renameItemsForAi, restoreItemsForAi, trashItemsForAi } from "@/lib/domain/mcp/tools/organize";

if (!/@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) {
  console.error("organizing:smoke runs only against a local database");
  process.exit(1);
}

let failures = 0;
function check(ok: boolean, name: string, detail?: unknown) {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : `: ${JSON.stringify(detail)}`}`);
}

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- smoke script reads loose tool results
const ask = { userRequest: "smoke test" };

async function main() {
  const user = await prisma.user.create({ data: { email: `organizing-smoke-${Date.now()}@example.test`, username: `orgsmoke${Date.now()}` } as never });
  const node = async (title: string, contentType: string, parentId: string | null, displayOrder: number, extra: Any = {}) =>
    (await prisma.contentNode.create({ data: { ownerId: user.id, title, slug: `${title}-${Math.random()}`.toLowerCase(), contentType, parentId, displayOrder, ...extra } as never })).id;
  const principal = (rootIds: string[] = []) => ({ userId: user.id, origin: "http://localhost:3015", token: { id: "00000000-0000-4000-8000-000000000001", name: "Smoke", rootIds, capabilities: [] } }) as unknown as McpPrincipal;
  // One scope per call, as the server does: it caches the tree for a request.
  const run = async (fn: (s: McpScope, p: McpPrincipal, a: any, ...rest: any[]) => Promise<any>, args: Any, roots: string[] = [], ...rest: any[]): Promise<Any> => { // eslint-disable-line @typescript-eslint/no-explicit-any -- smoke script
    const p = principal(roots);
    const r = await fn(new McpScope(p), p, args, ...rest);
    return { ...r.structuredContent, isError: r.isError === true, text: r.content?.[0]?.text ?? "", raw: r };
  };
  const order = async (parentId: string | null) =>
    (await prisma.contentNode.findMany({ where: { ownerId: user.id, parentId, deletedAt: null }, orderBy: { displayOrder: "asc" }, select: { title: true } })).map((r) => r.title).join("");
  const yes = { mcpReq: { inputResponses: { confirm: { action: "accept", content: { confirm: true } } } } };
  const no = { mcpReq: { inputResponses: { confirm: { action: "decline" } } } };
  const silent = { mcpReq: {} };

  try {
    const src = await node("Source", "folder", null, 0);
    const dst = await node("Dest", "folder", null, 1);
    const [a, b, c, d] = [await node("A", "note", src, 0), await node("B", "note", src, 1), await node("C", "note", src, 2), await node("D", "note", src, 3)];
    const x = await node("X", "note", dst, 0);
    const y = await node("Y", "note", dst, 1);

    const plan = await run(moveItemsForAi, { ...ask, items: [a, c], to: dst, mode: "plan" });
    check(plan.changed === 0 && (await order(src)) === "ABCD", "a plan moves nothing", plan.text);

    const moved = await run(moveItemsForAi, { ...ask, items: [c, a, b], to: dst, after: x });
    check(moved.changed === 3 && (await order(dst)) === "XCABY" && (await order(src)) === "D", "a batch lands after the named item, in the order given", [await order(dst), moved.text]);
    for (const u of moved.undo) await run(moveItemsForAi, { ...ask, ...u });
    check((await order(src)) === "ABCD" && (await order(dst)) === "XY", "replaying the receipt's undo restores both folders exactly", [await order(src), await order(dst), moved.undo]);

    await run(moveItemsForAi, { ...ask, items: [a, b], to: dst });
    check((await order(dst)) === "XYAB", "without after, items go to the end in order", await order(dst));
    const reorder = await run(moveItemsForAi, { ...ask, items: [b, y], after: "first" });
    check((await order(dst)) === "BYXA", "leaving out to reorders in place", await order(dst));
    for (const u of reorder.undo) await run(moveItemsForAi, { ...ask, ...u });
    check((await order(dst)) === "XYAB", "a reorder undoes too", await order(dst));

    const inner = await node("Inner", "folder", dst, 9);
    check((await run(moveItemsForAi, { ...ask, items: [c, dst], to: inner })).isError && (await order(src)) === "CD", "a folder can't go inside itself, and the rest of the batch stays put");
    check((await run(moveItemsForAi, { ...ask, items: [c, "not-an-id"], to: dst })).isError, "a malformed id is refused, not a crash");
    check((await run(moveItemsForAi, { userRequest: " ", items: [c], to: dst })).isError, "no user request, no move");

    const scoped = [src];
    check((await run(moveItemsForAi, { ...ask, items: [c], to: dst }, scoped)).isError, "a scoped token can't move an item out of its folder");
    check((await run(moveItemsForAi, { ...ask, items: [x], to: src }, scoped)).isError, "…nor pull one in");
    check((await run(moveItemsForAi, { ...ask, items: [c], to: "root" }, scoped)).isError, "…nor reach the top level");
    check((await run(trashItemsForAi, { ...ask, items: [src] }, scoped, yes, { canElicit: true })).isError, "…nor trash its own root");
    check((await order(src)) === "CD" && (await order(dst)) === "XYABInner", "none of those refusals changed anything");

    const demo = await node("Demo", "demo", null, 5);
    const page = await node("index", "note", demo, 0);
    check((await run(moveItemsForAi, { ...ask, items: [c], to: demo })).isError, "nothing moves into a Live Demo");
    check((await run(renameItemsForAi, { ...ask, renames: [{ id: page, title: "Z" }] })).isError, "a demo's files aren't renamed here");
    check((await run(trashItemsForAi, { ...ask, items: [demo] }, [], yes, { canElicit: true })).isError, "a demo isn't trashed here");

    const renamed = await run(renameItemsForAi, { ...ask, renames: [{ id: src, title: " Archive " }, { id: c, title: "C" }] });
    check(renamed.changed === 1 && renamed.unchanged === 1 && (await prisma.contentNode.findUnique({ where: { id: src } }))?.title === "Archive", "a folder is renamed; an unchanged title counts as unchanged", renamed.text);
    check((await run(renameItemsForAi, { ...ask, renames: [{ id: c, title: "New" }, { id: d, title: "" }] })).isError && (await order(src)) === "CD", "one bad title and nothing is renamed");

    const deep = await node("Deep", "note", inner, 0);
    const asked = await run(trashItemsForAi, { ...ask, items: [dst] }, [], silent, { canElicit: true });
    check(!asked.raw.content && (await order(null)).includes("Dest"), "a client that can ask is asked, and nothing is trashed yet", asked.raw);
    check((await run(trashItemsForAi, { ...ask, items: [dst] }, [], no, { canElicit: true })).isError && (await order(null)).includes("Dest"), "a no trashes nothing");
    const trashed = await run(trashItemsForAi, { ...ask, items: [dst, x] }, [], yes, { canElicit: true });
    const liveInside = await prisma.contentNode.count({ where: { id: { in: [dst, x, y, inner, deep] }, deletedAt: null } });
    check(trashed.changed === 1 && liveInside === 0, "a yes trashes the folder with everything in it, once", trashed.text);
    const listed = await run(restoreItemsForAi, {});
    check(listed.total === 1 && listed.items[0].id === dst && listed.items[0].holds === 6, "the trash lists one entry that says what it holds", listed.items);
    check((await run(restoreItemsForAi, {}, [src])).total === 0, "a scoped token doesn't see it");
    check((await run(restoreItemsForAi, { items: [deep] })).isError, "an item isn't restored into a folder still in the trash");
    const restored = await run(restoreItemsForAi, { ...ask, items: [dst] });
    check(restored.changed === 1 && (await order(dst)) === "XYABInner" && (await order(inner)) === "Deep", "restoring brings back the whole folder in order", restored.text);

    const many = await Promise.all(Array.from({ length: 25 }, (_, i) => node(`Long title ${"w".repeat(120)} ${i}`, "note", src, 10 + i)));
    await run(moveItemsForAi, { ...ask, items: many, to: dst });
    const notices = await prisma.activityEvent.findMany({ where: { actorLabel: 'MCP token "Smoke"', recipients: { some: { userId: user.id } } }, select: { payload: true } });
    check(notices.some((n) => (n.payload as Any).title === "MCP moved 25 items"), "a full batch still posts its notice", notices.length);
  } finally {
    await prisma.$executeRaw`DELETE FROM "ContentNode" WHERE "ownerId" = ${user.id}::uuid`;
    await prisma.user.delete({ where: { id: user.id } });
  }
}

Promise.resolve(withTrace("organizing-smoke", main))
  .catch((error) => { failures++; console.error(error); })
  .finally(() => {
    console.log(failures === 0 ? "\norganizing:smoke — all passed" : `\norganizing:smoke — ${failures} failure(s)`);
    process.exit(failures === 0 ? 0 : 1);
  });
