---
date: 2026-12-31
branch: fix/bug-squash-2026-W53
---

**December 31, 2026** *(branch `fix/bug-squash-2026-W53`, the standing bug-squash PR #418; no migration, no TipTap change, no Hocuspocus redeploy, no desktop rebuild)* — Folder Studio chat fix, unread chat signal, flashcards review option

**Fixed — a Folder Studio run lands in a saved chat.** Picking a studio tool streamed into the AI Chat tab, but leaving the rail and returning showed an empty chat with no tab for it. The hand-off sent into the sidebar's transient state with no `conversationId`, and the chat route persists only turns that carry one, so the run was a scratch chat. `StudioTab` now saves a chat first (`ensureFolderChat`: reuse the folder's chat, or create one with the panel's own create request), and the engine's studio effect waits for a bound conversation, loaded history and a ready chat, leaving the stash in storage until then, which also closes a first-render race and a history-loader wipe that applied even when the folder already had chats.

**Added — unread chat signal.** A conversation left with a turn still running is flagged in an in-memory store (`state/chat-unread-store.ts`, cleared on sign-out); `ChatPanel` sets the flag when it stops being viewed mid-turn and clears it when viewed. The rail's AI Chat tab wears a dot while it is not the open rail, and each conversation tab and the overflow "…" button show which chat holds the unseen reply. No new request; it reads the existing tab cache.

**Added — Flashcards tile "Review existing flashcards".** Opens the review overlay on the cards made on or under the open folder (source = the folder or any live item beneath it). The list and count routes take `sourceFolderId` and share `folderSourceContentIds`, so the count on the button and the session agree. The button is disabled with a plain line when there are none, and the launcher toasts instead of opening an empty overlay if a count went stale. Hosted by the already-mounted `FlashcardSelectionLauncher` through `dg:flashcards-review-folder`.

**Gates that ran.** `pnpm typecheck` on each of the three commits; on the final tree `extensions:check`, `regions:check`, `palettes:check`, `contrast:check`, `census:coverage:check`, `chat:workspaces:check`, `right-sidebar:default:check`, `polling:check`, `demos:gateway:check`, `flashcards:tools:check`, `mcp:flashcards:check`, `scribe:check`, `status:check` and the new `studio:chat:check` (25 checks, 13 of 13 mutations killed). ESLint on every touched file: no warning over HEAD.

**What was not exercised.** None of it in a browser, and nothing against a model or a database. `pnpm build` was not run locally (CI builds it). The owner's three smoke lines cover the live flow.

**Stated limits.** The unread flag does not survive a page reload and is not set from the server (a reply that finishes on another device is not flagged). Separately, and not changed here: fresh assistant turns are persisted by the client, so whether a reply that finishes while the chat panel is unmounted is saved depends on the stream re-attaching on return; the unread smoke line checks it.

**Not done, on purpose.** The studio prompt still joins the conversation the rail opens on rather than always starting a new chat. "Review existing" plays every active card in scope, as the panel's Play does, not only what is due.
