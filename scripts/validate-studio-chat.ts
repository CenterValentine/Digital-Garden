/**
 * Gate: a Folder Studio run lands in a SAVED chat the rail can list, a chat the
 * user left mid-reply is flagged unread, and "review existing flashcards" only
 * fires on cards that exist.
 *
 * `pnpm studio:chat:check`
 *
 * Owner report (2026-12-31): pick a studio tool, a chat streams in the AI Chat
 * tab; leave the rail and come back and the chat is gone from the tab list. The
 * studio hand-off sent into the sidebar's blank state with no conversationId,
 * and the chat route persists only turns that carry one — a scratch chat.
 *
 *  1. ensureFolderChat: reuses an existing chat; creates one (then reloads the
 *     tab list) only when the folder has none.
 *  2. The engine's studio effect waits to be bound AND for history, and the
 *     stash stays in storage until then.
 *  3. StudioTab saves a chat before it stashes the prompt and switches to chat.
 *  4. Unread: the store flags/clears, forgets on sign-out, ChatPanel flags a
 *     conversation left mid-turn, and the rail + tab strip show it.
 *  5. Review existing: the list and count routes share ONE folder scope, the
 *     tile disables on a zero count, the launcher toasts on an empty set.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ensureFolderChat,
  folderChatCreateBody,
  type FolderChatDeps,
} from "../extensions/studio/components/ensure-folder-chat";

let checks = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return Promise.resolve(fn()).then(() => {
    checks += 1;
    console.log(`  ✓ ${name}`);
  });
}

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

/** A fake world that records the order things happen in. */
function world(tabsBefore: string[]) {
  const calls: string[] = [];
  let created = false;
  const deps: FolderChatDeps = {
    loadTabs: async () => {
      calls.push("loadTabs");
      return (created ? [...tabsBefore, "new"] : tabsBefore).map((conversationId) => ({
        conversationId,
      }));
    },
    createChat: async () => {
      calls.push("createChat");
      created = true;
    },
    reloadTabs: async () => {
      calls.push("reloadTabs");
    },
  };
  return { calls, deps };
}

async function main() {
  console.log("Studio chat gate");

  // ── 1. ensureFolderChat ──
  await check("an existing chat is reused: nothing is created", async () => {
    const w = world(["a", "b"]);
    assert.equal(await ensureFolderChat("folder", w.deps), "existing");
    assert.deepEqual(w.calls, ["loadTabs"]);
  });
  await check("a folder with no chat gets one, then the tab list reloads", async () => {
    const w = world([]);
    assert.equal(await ensureFolderChat("folder", w.deps), "created");
    assert.deepEqual(w.calls, ["loadTabs", "createChat", "reloadTabs"]);
  });
  await check("a failed create rejects, so StudioTab never stashes a prompt for nothing", async () => {
    const w = world([]);
    w.deps.createChat = async () => {
      throw new Error("Couldn't start the folder chat");
    };
    await assert.rejects(() => ensureFolderChat("folder", w.deps), /Couldn't start/);
  });
  await check("the create body is the one the panel sends for a first message", () => {
    assert.deepEqual(folderChatCreateBody("f1"), {
      snapshotContentNodeIds: ["f1"],
      originContentNodeId: "f1",
    });
  });

  // ── 2. engine gate ──
  const engine = read("lib/domain/ai/use-conversation-engine.ts");
  const studioEffect = engine.slice(
    engine.indexOf("// ── Folder Studio tool invocation ──"),
    engine.indexOf("// ── send ──"),
  );
  await check("the studio effect exists", () => {
    assert.ok(studioEffect.includes("dg:studio-invoke:"), "studio hand-off effect not found");
  });
  await check("it waits for a bound conversation, loaded history, and a ready chat", () => {
    const guard = studioEffect.slice(
      studioEffect.indexOf("useEffect(() => {"),
      studioEffect.indexOf("let prompt"),
    );
    assert.ok(guard.includes("!conversationId"), "must not send unbound (scratch chat)");
    assert.ok(guard.includes("!historyReady"), "must not send before history loads");
    assert.ok(guard.includes('status !== "ready"'), "must still wait for a ready chat");
  });
  await check("the stash is read AFTER the guard, so it survives until the chat binds", () => {
    assert.ok(
      studioEffect.indexOf("!conversationId") < studioEffect.indexOf("sessionStorage.getItem"),
      "the guard must come before the stash is read and removed",
    );
  });
  await check("historyReady is a dependency, so the effect re-runs when history lands", () => {
    const deps = studioEffect.slice(studioEffect.lastIndexOf("}, ["));
    assert.ok(deps.includes("historyReady"), "historyReady missing from the effect deps");
    assert.ok(deps.includes("conversationId"), "conversationId missing from the effect deps");
  });

  // ── 3. StudioTab ──
  const tab = read("extensions/studio/components/StudioTab.tsx");
  await check("StudioTab saves a chat BEFORE stashing the prompt and switching to chat", () => {
    const ensure = tab.indexOf("await ensureSavedFolderChat(folderId)");
    const stash = tab.indexOf("dg:studio-invoke:${folderId}");
    const sw = tab.indexOf('setActiveTab(folderId, "chat")');
    assert.ok(ensure !== -1, "ensureSavedFolderChat is not awaited");
    assert.ok(ensure < stash && stash < sw, "order must be: save chat, stash, switch tab");
  });
  await check("the chat is created through the conversations API with the folder snapshot", () => {
    assert.ok(tab.includes('fetch("/api/conversations"'));
    assert.ok(tab.includes("folderChatCreateBody(id)"));
  });

  // ── 4. unread ──
  // The store persists nothing, but it imports the tab cache, which touches the
  // browser; give it the globals it reads at load.
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => void memory.set(k, v),
      removeItem: (k: string) => void memory.delete(k),
      clear: () => memory.clear(),
      key: (i: number) => Array.from(memory.keys())[i] ?? null,
      get length() {
        return memory.size;
      },
    },
  });
  const unreadMod = await import("../state/chat-unread-store");
  const { useChatUnreadStore, hasUnreadChat, forgetChatUnreadBrowserState } = unreadMod;
  const s = () => useChatUnreadStore.getState();

  await check("leaving a chat mid-reply flags it; viewing it clears the flag", () => {
    s().markUnread("c1");
    assert.equal(s().unread.c1, true);
    s().markRead("c1");
    assert.equal(s().unread.c1, undefined);
  });
  await check("flagging twice, and clearing a chat that was never flagged, change nothing", () => {
    s().markUnread("c1");
    const before = s().unread;
    s().markUnread("c1");
    assert.equal(s().unread, before, "re-flagging must not allocate a new map");
    s().markRead("never-flagged");
    assert.equal(s().unread, before, "clearing an unflagged chat must not allocate a new map");
    s().markRead("c1");
  });
  await check("hasUnreadChat answers for THIS content's tabs only", () => {
    const flags = { c1: true as const };
    assert.equal(hasUnreadChat([{ conversationId: "c1" }, { conversationId: "c2" }], flags), true);
    assert.equal(hasUnreadChat([{ conversationId: "c2" }], flags), false);
    assert.equal(hasUnreadChat([], flags), false);
    assert.equal(hasUnreadChat(undefined, flags), false);
  });
  await check("sign-out forgets every flag", () => {
    s().markUnread("c1");
    s().markUnread("c2");
    forgetChatUnreadBrowserState();
    assert.deepEqual(s().unread, {});
  });
  await check("the unread store persists nothing (storage is shared across accounts)", () => {
    const src = read("state/chat-unread-store.ts");
    assert.ok(!/persist\(|localStorage|sessionStorage/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")));
  });
  await check("forgetAccountBrowserState clears the unread flags", () => {
    const src = read("state/account-browser-state.ts");
    assert.ok(src.includes("forgetChatUnreadBrowserState()"));
  });

  const panel = read("components/content/ai/ChatPanel.tsx");
  await check("ChatPanel flags a conversation left mid-turn and clears it on view (not Scribe)", () => {
    const at = panel.indexOf("turnRunningRef");
    assert.ok(at !== -1, "turn-running tracking missing");
    const block = panel.slice(at, at + 1100);
    assert.ok(block.includes("if (isScribe || !conversationId) return;"));
    assert.ok(block.includes("markRead(conversationId)"));
    assert.ok(block.includes("if (turnRunningRef.current && viewCount(conversationId) === 0) markUnread(conversationId)"));
  });
  await check("the rail's Chat tab wears a dot, but not while it is the open rail", () => {
    const header = read("components/content/headers/RightSidebarHeader.tsx");
    assert.ok(header.includes("useHasUnreadChat(selectedContentId)"));
    assert.ok(header.includes('tabKey === "chat" && unreadChat && activeTab !== "chat"'));
  });
  await check("each conversation tab, and the folded-away overflow, show an unread dot", () => {
    const tabs = read("components/content/ai/SidebarChatTabs.tsx");
    assert.ok(tabs.includes("useIsChatUnread(conversationId)"));
    assert.ok(tabs.includes("overflowHasUnread"));
  });

  // ── 5. review existing ──
  await check("the list and count routes use the SAME folder scope helper", () => {
    for (const route of ["app/api/flashcards/route.ts", "app/api/flashcards/count/route.ts"]) {
      const src = read(route);
      assert.ok(
        /import \{ folderSourceContentIds \} from "@\/lib\/domain\/flashcards\/folder-scope"/.test(src),
        `${route} must import folderSourceContentIds`,
      );
      assert.ok(/folderSourceContentIds\(/.test(src), `${route} must CALL folderSourceContentIds`);
      assert.ok(src.includes("sourceFolderId"), `${route} must read sourceFolderId`);
    }
  });
  await check("the list route checks view access on the folder before listing", () => {
    const src = read("app/api/flashcards/route.ts");
    assert.ok(
      /assertSourceContentAccess\(\s*sourceFolderId/.test(src),
      "the folder must pass the same view-access check as sourceContentId",
    );
  });
  await check("the folder scope drops soft-deleted items and non-UUIDs", () => {
    const src = read("lib/domain/flashcards/folder-scope.ts");
    assert.ok(src.includes("deletedAt === null"));
    assert.ok(src.includes("isUuid(folderId)"));
  });
  await check("the tile disables on a zero count and says why", () => {
    const src = read("extensions/studio/components/FlashcardsReviewExisting.tsx");
    assert.ok(src.includes("disabled={loading || none}"));
    assert.ok(src.includes("No flashcards on or under this folder yet"));
  });
  await check("the launcher toasts on an empty set instead of opening an empty overlay", () => {
    const src = read("extensions/flashcards/components/FlashcardSelectionLauncher.tsx");
    assert.ok(src.includes("cards.length === 0"));
    assert.ok(src.includes("No flashcards to review here"));
  });
  await check("the Flashcards tile has the extra registered", () => {
    const src = read("extensions/studio/components/tile-extras.ts");
    assert.ok(/flashcards:\s*FlashcardsReviewExisting/.test(src));
  });

  console.log(`\nStudio chat gate: ${checks} checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
