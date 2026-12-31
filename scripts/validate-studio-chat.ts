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

  console.log(`\nStudio chat gate: ${checks} checks passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
