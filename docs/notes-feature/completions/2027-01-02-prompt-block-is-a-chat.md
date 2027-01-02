---
date: 2027-01-02
---
**January 2, 2027** *(branch `feat/chat-window-block`)* — The prompt block is now a chat

`/prompt` (also `/chat`) puts a live AI chat in a note. It starts a new chat,
filed under the note, when the first message is sent, or shows an existing one.
The same chat open in the sidebar, the full page and several notes stays in
step within a browser tab, with one of them saving each turn
(`conversation-mirror.ts`); another tab or device sees changes when it loads
the chat. In the file tree, a chat started in a note nests under it; a chat that
lives elsewhere shows as a shortcut in the note's referenced content for as long
as a block shows it. Existing prompt blocks became chats without a migration, and a saved
question and answer still publishes as before. A published page never contains
the chat, its title or an unsent draft. Chat surfaces now share one event
stream instead of opening one each.

Chats answer in the language you write in, and comments are now a sticky note
everywhere, so the Comments tab no longer looks like AI Chat beside it.

Needs a Hocuspocus redeploy after merge: an older server drops the block's link
to its chat, and doesn't write the shortcut.
