/**
 * The chat note editor's server side against a real database: creating without
 * duplicates, saving with nothing lost, and who may do it. Then the same notes with a
 * live copy, through a real collaboration server and a real web-editor connection.
 *
 * Local Postgres only; a throwaway user, removed afterwards. Starts its own
 * collaboration server on a free port, and stops it.
 *
 *   pnpm note-editor:smoke
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { isDeepStrictEqual } from "node:util";
import { getSchema, type JSONContent } from "@tiptap/core";
import { HocuspocusProvider } from "@hocuspocus/provider";
import { TiptapTransformer } from "@hocuspocus/transformer";
import * as Y from "yjs";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { storeCollaborationYDocState } from "@/lib/domain/collaboration/documents";
import { getCollaborationServerExtensions } from "@/lib/domain/collaboration/extensions";
import { applyNoteEdit } from "@/lib/domain/collaboration/note-edit-ops";
import { createCollaborationToken, getCollaborationDocumentName } from "@/lib/domain/collaboration/tokens";
import { applySplice, spliceBetween } from "@/lib/domain/note-editor/merge";
import { checker, connectAs, EDITOR_CAPS, withPerson, type ToolReply } from "./lib/note-editor-harness";

const { check, finish } = checker();
const garden = getSchema(getCollaborationServerExtensions());
const p = (text: string, marks?: JSONContent["marks"]): JSONContent => ({ type: "paragraph", content: [{ type: "text", text, ...(marks ? { marks } : {}) }] });
const facts = (r: ToolReply) => (r._meta?.["garden/editor"] ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- a test reading loose JSON
const said = (r: ToolReply) => JSON.stringify([r.content, r.structuredContent]);
const textOf = async (id: string) => (await prisma.notePayload.findUniqueOrThrow({ where: { contentId: id } })).searchText;
const jsonOf = async (id: string) => (await prisma.notePayload.findUniqueOrThrow({ where: { contentId: id } })).tiptapJson as JSONContent;
/** Postgres returns JSON keys in its own order. */
const equal = (a: unknown, b: unknown) => isDeepStrictEqual(JSON.parse(JSON.stringify(a ?? null)), JSON.parse(JSON.stringify(b ?? null)));
/** A port nobody has: other checkouts run collaboration servers on this Mac too. */
const freePort = () => new Promise<number>((done) => { const s = createServer().listen(0, () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Call = Awaited<ReturnType<typeof connectAs>>;

/** A minimal View: holds what it loaded, sends the difference. */
async function edit(call: Call, id: string, ticket: string) {
  let { revision, blocks } = facts(await call("garden_load_editor", { id, ticket })) as { revision: string; blocks: JSONContent[] };
  return {
    get blocks() { return blocks; },
    get revision() { return revision; },
    async reload() {
      ({ revision, blocks } = facts(await call("garden_load_editor", { id, ticket })) as { revision: string; blocks: JSONContent[] });
    },
    async save(next: JSONContent[]) {
      const splice = spliceBetween(blocks, next) ?? { start: 0, remove: 0, insert: [] };
      const reply = facts(await call("garden_save_editor", { id, ticket, base: revision, start: splice.start, remove: splice.remove, insert: JSON.stringify(splice.insert) }));
      if (reply.status === "saved") {
        revision = reply.revision;
        blocks = applySplice(blocks, { ...splice, insert: reply.corrected ?? splice.insert });
      }
      return reply;
    },
  };
}

async function main() {
  await withPerson("server", async ({ userId, folderId }) => {
    const call = await connectAs(userId);

    console.log("\nOpening");
    const homeless = await call("garden_open_editor", { title: "Learning Philosophy" });
    check(homeless.isError === true && said(homeless).includes(folderId), "with no folder named, nothing is created and the folders are listed");
    const [first, ...rest] = await Promise.all([1, 2, 3, 4].map(() => call("garden_open_editor", { title: "Learning Philosophy", parentId: folderId })));
    const id = String(first.structuredContent?.id);
    check(rest.every((r) => r.structuredContent?.id === id) && (await prisma.contentNode.count({ where: { ownerId: userId, contentType: "note" } })) === 1, "four identical requests at once make one note");
    const ticket = String(facts(first).ticket);
    check(ticket.length > 20 && !said(first).includes(ticket), "the ticket is not in anything the model reads");
    check(String(first.structuredContent?.openUrl).endsWith(`/open/${id}`), "the result carries the note's link");

    console.log("\nWriting");
    const editor = await edit(call, id, ticket);
    check((await editor.save([p("I learn by teaching.")])).status === "saved" && (await textOf(id)).includes("I learn by teaching."), "a save is in the database when it says saved");
    check(!said(await call("garden_load_editor", { id, ticket })).includes("teaching"), "loading puts no note text where the model reads");
    check(said(await call("garden_read", { id })).includes("I learn by teaching."), "garden_read gives the model the saved text when it is asked to look");
    check(facts(await call("garden_load_editor", { id, ticket, known: editor.revision })).status === "current", "asking again costs one word when nothing changed");
    const again = await call("garden_open_editor", { title: "Learning Philosophy", parentId: folderId });
    check(again.isError === true && again.structuredContent?.existingId === id, "asking for that title again names the written note instead of making another");
    check((await call("garden_open_editor", { id })).structuredContent?.id === id, "it opens by id");
    const other = await call("garden_open_editor", { title: "Learning Philosophy", parentId: folderId, another: true });
    check(other.structuredContent?.created === true && other.structuredContent.id !== id, "a second one is made only when asked for");
    const race = await Promise.all(["a", "b", "c"].map(async (x) => (await edit(call, id, ticket)).save([p(`race ${x}`)])));
    check(race.filter((r) => r.status === "saved").length === 1 && race.filter((r) => r.status === "stale" && r.now).length === 2, "of three saves from one version, one lands and two are told what the note says now");

    console.log("\nNothing lost");
    const rich = garden.nodeFromJSON({
      type: "doc",
      content: [
        p("intro"),
        { type: "cardPanel", content: [p("keep me")] },
        { type: "paragraph", content: [{ type: "text", text: "tagged " }, { type: "tag", attrs: { tagId: null, tagName: "ideas", slug: "ideas", color: null } }] },
        p("PRIVATE-WORDS", [{ type: "privateText" }]),
        { type: "excalidrawBlock", attrs: { blockId: "draw-1" } },
      ],
    }).toJSON() as JSONContent;
    await prisma.notePayload.update({ where: { contentId: id }, data: { tiptapJson: rich as unknown as Prisma.InputJsonValue, metadata: { charter: { kept: true } } } });
    const loaded = await call("garden_load_editor", { id, ticket });
    check(!JSON.stringify(loaded).includes("PRIVATE-WORDS"), "private words are in no part of what is sent out");
    const richEditor = await edit(call, id, ticket);
    const full = richEditor.blocks;
    await richEditor.save([p("intro, longer"), ...full.slice(1)]);
    check(equal((await jsonOf(id)).content?.slice(1), rich.content?.slice(1)), "typing in one paragraph leaves the other blocks exactly as they were");
    check(JSON.stringify((await prisma.notePayload.findUniqueOrThrow({ where: { contentId: id } })).metadata).includes('"kept":true'), "the note's other metadata survives a save");
    const history = () => prisma.contentHistory.count({ where: { contentId: id } });
    const copies = await history();
    for (const n of [1, 2, 3]) await richEditor.save([p(`intro ${n}`), ...full.slice(1)]);
    check((await history()) === copies && copies >= 1, `more typing adds no recovery copies (${copies})`);
    const beforeDelete = richEditor.blocks;
    await richEditor.save([beforeDelete[0], ...beforeDelete.slice(2)]);
    check((await history()) === copies + 1 && !(await textOf(id)).includes("keep me"), "deleting a block the editor can't show keeps a recovery copy");
    const undone = await richEditor.save(beforeDelete);
    check(undone.status === "saved" && equal((await jsonOf(id)).content?.[1], rich.content?.[1]), "undoing that brings the block back exactly");
    const bad = await call("garden_save_editor", { id, ticket, base: richEditor.revision, start: 0, remove: 0, insert: "{not json" });
    check(facts(bad).status === "invalid", "a malformed change is refused");

    console.log("\nNote links");
    const target = await prisma.contentNode.create({ data: { ownerId: userId, title: "On Practice", slug: `practice-${Date.now()}`, contentType: "note" } });
    const binned = await prisma.contentNode.create({ data: { ownerId: userId, title: "Binned", slug: `binned-${Date.now()}`, contentType: "note", deletedAt: new Date() } });
    const link = (attrs: Record<string, unknown>) => ({ type: "wikiLink", attrs });
    const linked = String((await call("garden_open_editor", { title: "Links", parentId: folderId })).structuredContent?.id);
    const linkLine = (...nodes: object[]) => ({ type: "paragraph", content: nodes });
    await prisma.notePayload.update({ where: { contentId: linked }, data: { tiptapJson: { type: "doc", content: [
      linkLine(link({ targetId: target.id, targetTitle: "An old name" })),
      { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [linkLine(link({ targetId: null, targetTitle: "on practice" }))] }] }] },
      linkLine(link({ targetId: binned.id, targetTitle: "Binned" })),
      linkLine(link({ targetId: "reader:scripture/kjv", targetTitle: "On Practice" })),
      linkLine(link({ targetId: null, targetTitle: "No such note" })),
      linkLine(link({ targetId: null, targetTitle: "On Practice", headingSlug: "on-practice" })),
    ] } as unknown as Prisma.InputJsonValue } });
    const { editorTicket: ticketFor } = await import("@/lib/domain/note-editor/server");
    const linksSeen = async (as: Call) => {
      const page = facts(await as("garden_load_editor", { id: linked, ticket: ticketFor(userId, linked) }));
      const inner = (b: JSONContent): JSONContent => (b.type === "sealedInline" ? b : inner((b.content as JSONContent[])[0]));
      return (page.blocks as JSONContent[]).map((b) => page.links[inner(b).attrs?.ref] ?? null);
    };
    check(equal(await linksSeen(call), [target.id, target.id, null, null, null, null]), "a link leads to its note by id, whatever it is called now, or by exact title, in a table too; one that leads nowhere doesn't pretend");
    check(equal(await linksSeen(await connectAs(userId, EDITOR_CAPS, [folderId])), [target.id, null, null, null, null, null]), "a connection limited to a folder isn't told what titles exist outside it");

    console.log("\nMaking note links");
    const linkTicket = ticketFor(userId, linked);
    const item = (title: string, contentType: "note" | "chat" | "template" | "env" | "data", parentId: string | null = null) => prisma.contentNode.create({ data: { ownerId: userId, title, slug: `made-${crypto.randomUUID()}`, contentType, parentId } });
    const near = await item("Practice log", "note", folderId);
    await Promise.all([item("Practice chat", "chat"), item("Practice template", "template"), item("Practice keys", "env"), item("Practice table", "data"), item("100% practice_", "note"), item("Another", "note"), item("And another", "note")]);
    const find = async (as: Call, words: string) => facts(await as("garden_load_editor", { id: linked, ticket: linkTicket, find: words })).notes as Array<{ id: string; ref: string; title: string; folder: string | null }>;
    const titles = (found: Array<{ title: string }>) => found.map((n) => n.title).join("|");
    const offered = await find(call, "PRACTICE");
    check(["Practice log", "Practice table"].includes(offered[0]?.title) && titles([...offered].sort((a, b) => a.title.localeCompare(b.title))) === "100% practice_|On Practice|Practice log|Practice table", `titles with the words in them, those that start with them first; no templates, secrets, deleted items or ungranted chats (${titles(offered)})`);
    check((await find(call, "on practice"))[0]?.id === target.id && offered.find((n) => n.id === near.id)?.folder === "Essays", "an exact title leads, and each says which folder it is in");
    check(titles(await find(call, "%")) === "100% practice_" && titles(await find(call, "e_")) === "100% practice_", "a % or _ is only a character");
    const latest = await find(call, "");
    check(latest.length === 8 && latest.every((n) => n.id !== linked) && (await find(call, "links")).length === 0, `nothing typed offers the latest eight, and a note isn't offered itself (${titles(latest)})`);
    const chats = await connectAs(userId, [...EDITOR_CAPS, "garden:read-chats"]);
    check(titles(await find(chats, "practice chat")) === "Practice chat", "chats are offered when the connection may read them");
    const narrow = await connectAs(userId, EDITOR_CAPS, [folderId]);
    check(titles(await find(narrow, "practice")) === "Practice log", "a connection limited to a folder is offered only what is in it");
    const asked = await call("garden_load_editor", { id: linked, ticket: linkTicket, find: "practice" });
    check(!said(asked).includes("ractice"), "the titles go to the editor, not to the model");

    const linkEditor = await edit(call, linked, linkTicket);
    const madeLink = (n: { ref: string; title: string }): JSONContent => ({ type: "paragraph", content: [{ type: "sealedInline", attrs: { ref: n.ref, kind: "wikiLink", label: n.title, preview: "" } }] });
    const saveLink = async (as: Call, n: { ref: string; title: string }, to: string) => facts(await as("garden_save_editor", { id: linked, ticket: linkTicket, base: linkEditor.revision, start: 0, remove: 0, insert: JSON.stringify([madeLink(n)]), links: JSON.stringify({ [n.ref]: to }) }));
    check((await saveLink(call, { ref: "i_made-up", title: "Binned" }, binned.id)).status === "unknown-ref", "a link to a deleted note is refused");
    check((await saveLink(narrow, { ref: "i_made-up", title: "On Practice" }, target.id)).status === "unknown-ref", "so is one to a note this connection can't reach");
    await withPerson("linked", async (stranger) => {
      const theirs = await prisma.contentNode.create({ data: { ownerId: stranger.userId, title: "Practice of theirs", slug: `theirs-${Date.now()}`, contentType: "note" } });
      check((await saveLink(call, { ref: "i_made-up", title: "x" }, theirs.id)).status === "unknown-ref" && !titles(await find(call, "practice of")).length, "another person's note is neither offered nor linked");
    });
    const choice = (await find(call, "On Practice"))[0];
    const linkSaved = await saveLink(call, choice, choice.id);
    const storedLink = (await jsonOf(linked)).content?.[0].content?.[0];
    check(linkSaved.status === "saved" && !linkSaved.corrected && storedLink?.type === "wikiLink" && storedLink.attrs?.targetId === target.id && storedLink.attrs.targetTitle === "On Practice", "a picked note is stored as Thinketh's own link to it");
    check((await linksSeen(call))[0] === target.id, "and leads there when the note is opened again");

    console.log("\nTitles");
    const named = facts(await call("garden_save_editor", { id, ticket, title: "On Learning", baseTitle: "Learning Philosophy" }));
    check(named.titleStatus === "saved" && (await prisma.contentNode.findUniqueOrThrow({ where: { id } })).title === "On Learning", "a new title is saved without touching the text");
    const resent = facts(await call("garden_save_editor", { id, ticket, title: "On Learning", baseTitle: "Learning Philosophy" }));
    check(resent.titleStatus === "saved", "the same rename sent twice is confirmed, not a conflict");
    const lost = facts(await call("garden_save_editor", { id, ticket, title: "Mine", baseTitle: "Learning Philosophy" }));
    check(lost.titleStatus === "conflict" && lost.title === "On Learning", "a title changed elsewhere is not overwritten");
    const noOrganize = await connectAs(userId, ["garden:read", "garden:write-files"]);
    const denied = facts(await noOrganize("garden_save_editor", { id, ticket, title: "Sneaky", baseTitle: "On Learning" }));
    check(denied.titleStatus === "not-allowed" && facts(await noOrganize("garden_load_editor", { id, ticket })).canRename === false, "without the Organize grant the title can't be changed, and the editor is told");

    console.log("\nWho may");
    const refused = async (reply: Promise<ToolReply>) => { const r = await reply; return r.isError === true || facts(r).status === "gone"; };
    const readOnly = await connectAs(userId, ["garden:read"]);
    check((await Promise.all(["garden_open_editor", "garden_load_editor", "garden_save_editor"].map((t) => refused(readOnly(t, { id, ticket }))))).every(Boolean), "a connection without Write files can do none of it");
    check(await refused(call("garden_save_editor", { id, ticket: "x".repeat(43), base: "x" })), "a save with a made-up ticket is refused");
    const [inside, outside] = await Promise.all([connectAs(userId, EDITOR_CAPS, [folderId]), prisma.contentNode.create({ data: { ownerId: userId, title: "Elsewhere", slug: `elsewhere-${Date.now()}`, contentType: "folder" } }).then((f) => connectAs(userId, EDITOR_CAPS, [f.id]))]);
    check(!(await refused(inside("garden_load_editor", { id, ticket }))) && (await refused(outside("garden_load_editor", { id, ticket }))) && (await refused(outside("garden_open_editor", { id }))), "a connection limited to a folder reaches only the notes in it");
    await withPerson("stranger", async (stranger) => {
      const theirs = await connectAs(stranger.userId);
      const { editorTicket } = await import("@/lib/domain/note-editor/server");
      check((await refused(theirs("garden_open_editor", { id }))) && (await refused(theirs("garden_load_editor", { id, ticket }))) && (await refused(theirs("garden_save_editor", { id, ticket: editorTicket(stranger.userId, id), base: richEditor.revision }))), "another person can't open, load or save it, even with a valid ticket of their own");
    });
    await prisma.contentNode.update({ where: { id: folderId }, data: { deletedAt: new Date() } });
    check(await refused(inside("garden_load_editor", { id, ticket })), "nor does a folder in the trash give reach");
    await prisma.contentNode.update({ where: { id: folderId }, data: { deletedAt: null } });

    console.log("\nA note with a live copy");
    const port = String(await freePort());
    process.env.NEXT_PUBLIC_HOCUSPOCUS_URL = `ws://localhost:${port}`;
    const live = String(other.structuredContent?.id);
    const liveTicket = String(facts(other).ticket);
    const start = garden.nodeFromJSON({ type: "doc", content: [p("one"), p("two"), { type: "callout", content: [p("live callout")] }, p("bold", [{ type: "bold" }])] }).toJSON() as JSONContent;
    const seedDoc = TiptapTransformer.toYdoc(start, "default", getCollaborationServerExtensions());
    await storeCollaborationYDocState(prisma, getCollaborationDocumentName(live), Y.encodeStateAsUpdate(seedDoc));
    const liveEditor = await edit(call, live, liveTicket);
    const down = await liveEditor.save([p("one!"), ...liveEditor.blocks.slice(1)]);
    check(down.status === "unavailable" && !(await textOf(live)).includes("one!"), "with the collaboration server down, nothing is written and nothing is called saved");

    let server: ChildProcess | null = null;
    let web: HocuspocusProvider | null = null;
    try {
      server = spawn(process.execPath, ["--import", "tsx", "server/hocuspocus/bootstrap.ts"], { env: { ...process.env, HOCUSPOCUS_PORT: port, PORT: port }, stdio: "ignore" });
      for (let i = 0; i < 100; i += 1) {
        if (await fetch(`http://localhost:${port}/readyz`).then((r) => r.ok, () => false)) break;
        await wait(200);
      }
      const t0 = Date.now();
      const saved = await liveEditor.save([p("one!"), ...liveEditor.blocks.slice(1)]);
      check(saved.status === "saved" && (await textOf(live)).includes("one!"), `it saves through the live document, and storage has it (${Date.now() - t0} ms)`);

      const webDoc = new Y.Doc();
      const name = getCollaborationDocumentName(live);
      web = new HocuspocusProvider({ url: `ws://localhost:${port}`, name, document: webDoc, token: createCollaborationToken({ contentId: live, documentName: name, userId, ownerId: userId, accessLevel: "owner", readOnly: false }) });
      await Promise.race([new Promise<void>((done) => { if (web?.isSynced) done(); else web?.on("synced", () => done()); }), wait(8000).then(() => { throw new Error("the web editor never synced"); })]);
      const webText = () => JSON.stringify(TiptapTransformer.fromYdoc(webDoc, "default"));
      check(webText().includes("one!"), "a web editor that opens the note sees it");
      await liveEditor.save([liveEditor.blocks[0], p("two from chat"), ...liveEditor.blocks.slice(2)]);
      await wait(150);
      check(webText().includes("two from chat") && webText().includes("live callout"), "an open web editor receives the next one as it happens");

      const typed = TiptapTransformer.fromYdoc(webDoc, "default") as JSONContent;
      applyNoteEdit(webDoc, { mode: "replace", content: { ...typed, content: [...(typed.content ?? []), p("typed in the app, not stored yet")] }, destructiveApproved: true });
      await wait(150);
      const stale = await liveEditor.save([p("one, again"), ...liveEditor.blocks.slice(1)]);
      check(stale.status === "stale" && JSON.stringify(stale.now).includes("typed in the app"), "words typed in the app a moment ago count as a newer version, before they are stored");
      const caught = await edit(call, live, liveTicket);
      const both = await caught.save([p("one, again"), ...caught.blocks.slice(1)]);
      await wait(150);
      check(both.status === "saved" && webText().includes("one, again") && webText().includes("typed in the app"), "after catching up, both people's words are in the note");
      const offer = facts(await call("garden_load_editor", { id: live, ticket: liveTicket, find: "on practice" })).notes[0];
      const linkedLive = facts(await call("garden_save_editor", { id: live, ticket: liveTicket, base: caught.revision, start: 1, remove: 0, insert: JSON.stringify([madeLink(offer)]), links: JSON.stringify({ [offer.ref]: offer.id }) }));
      await wait(150);
      check(linkedLive.status === "saved" && webText().includes(`"targetId":"${target.id}"`), "a note link made in the chat arrives in the open web editor");
      await caught.reload();
      const blank = await caught.save([{ type: "paragraph" }]);
      check(blank.status === "cannot-empty" && (await textOf(live)).includes("one, again"), "emptying a note the live store would refuse to blank is declined, not faked");
      const old = await fetch(`http://localhost:${port}/internal/apply`, { method: "POST", headers: { "x-dg-collab-write": process.env.COLLABORATION_WRITE_SECRET ?? "" }, body: JSON.stringify({ mode: "editor", contentId: live, expectedOwnerId: folderId, key: "k", change: { base: "x", start: 0, remove: 0, insert: [] } }) });
      check(old.status === 403, "the collaboration server checks the owner itself");

      const times: number[] = [];
      for (let i = 0; i < 12; i += 1) { const s = Date.now(); await caught.save([p(`timing ${i}`), ...caught.blocks.slice(1)]); times.push(Date.now() - s); }
      console.log(`  · live save, median of ${times.length}: ${times.sort((a, b) => a - b)[6]} ms (local)`);
    } finally {
      web?.destroy();
      server?.kill("SIGTERM");
    }

    const plain = String((await call("garden_open_editor", { title: "Timing", parentId: folderId })).structuredContent?.id);
    const { editorTicket } = await import("@/lib/domain/note-editor/server");
    const timed = await edit(call, plain, editorTicket(userId, plain));
    await timed.save(Array.from({ length: 300 }, (_, i) => p(`Paragraph ${i} with a sentence of ordinary length to stand in for real writing.`)));
    const plainTimes: number[] = [];
    for (let i = 0; i < 20; i += 1) { const s = Date.now(); await timed.save([p(`timing ${i}`), ...timed.blocks.slice(1)]); plainTimes.push(Date.now() - s); }
    console.log(`  · ordinary save of a 300-paragraph note, median of ${plainTimes.length}: ${plainTimes.sort((a, b) => a - b)[10]} ms (local, in-process)`);
  });
  await prisma.$disconnect();
  finish("note editor server smoke");
}

main().catch((error) => { console.error(error); process.exit(1); });
