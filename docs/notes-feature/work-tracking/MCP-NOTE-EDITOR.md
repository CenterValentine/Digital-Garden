# Chat note editor: implementation report

An editor for a real garden note that opens inside an AI conversation. The person types, it saves by itself, and the assistant isn't involved and isn't shown the text.

**Status:** built, tested locally, frozen for comparative review at `db21f6dc`, then changed at the user's request ([what and why](#after-the-freeze)). **It has been used in ChatGPT, where autosave works, but the later changes haven't been seen there, and it hasn't been tried in Claude.** The user chose this version for a pull request on 2027-01-02. It isn't deployed.

Three things need a person before this could ship:

1. **Try it in the real apps** ([steps](#real-host-test)). The open question is whether each autosave asks for approval. Neither vendor documents it.
2. **Decide how the save tool is labelled** ([below](#open-decision-destructivehint)). It changes how often the apps ask.
3. **Redeploy the collaboration server with the app.** Until then, notes that have been opened in Thinketh's own editor can't be saved from the chat. They say "Save failed", and nothing is written.

## After the freeze

**The frozen entry for comparison is commit `db21f6dc`.** The rest of this report describes that commit, except where this section corrects it. On 2027-01-01 the user tried it in ChatGPT through a temporary public address and asked for changes, which are in later commits.

**Seen in ChatGPT.** Its calls carried the thread fields the desktop app sends, so this was probably the desktop app. ChatGPT in a browser may be untried.

- The editor draws inside the conversation. This is the first real-host result; Claude is still untried.
- Asked to "open a blank note", ChatGPT chose `garden_write_note` twice. It used the editor when the tool was named. The server's instructions never mentioned the editor. They now do, and so do both tools' descriptions; whether that is enough is untested in ChatGPT.
- **Autosave works.** Five headings typed in the editor were in the garden within seconds, with a request about every four seconds while typing. That pace rules out an approval for every save. Whether there was one at the start wasn't recorded.
- When the test server went offline, a returning editor said only "The note couldn't be loaded", while the assistant said the note was open. It now says that the garden didn't answer and that saved text is safe. The assistant still can't tell.
- The editor asked for too little height (15 px short; 43 px for a message), which gave it a second scrollbar. Fixed.

**Correction.** This report says neither vendor documents whether autosaves ask for approval. OpenAI [does say](https://developers.openai.com/api/docs/guides/custom-mcp-server) that write actions need confirmation by default, and that a choice can be remembered for the conversation. It doesn't say whether that covers calls made by a View.

**Changed**

- Checklist has a checkbox icon, and Quote has its own button. Typing `- [ ] ` now makes a checkbox, as `[ ] ` and `> ` already did. Thinketh's own rule for this wasn't reused: in a probe it left a plain bullet inside a checklist, which the schema refuses.
- Each of the six heading levels has its own size, and the style menu names all six.
- The header carries Thinketh's favicon, built in from `public/images/thinketh/mark.svg`.
- The header's actions are plain text ("Expand", "Open in Thinketh ↗"). **The user chose this from a picture that appears to be the other implementation's header** and asked for it here. Only the picture was used.
- The editor wears the palette chosen in Settings → Appearance. `garden_load_editor` sends its surface colors in `_meta`. The chat app still decides light or dark. The gate checks the contrast of each text color on its background, in every palette.
- **Tables and callouts are edited in place**, with every attribute kept (column widths, merged cells, callout types this editor has no name for). Tables can be added and given or relieved of rows and columns. Callouts have a type menu and a title, and `> [!tip] ` makes one. Anything inside them that the editor can't show is still a placeholder there.
- **Note links open their note.** The server resolves each by the app's rule (id, then exact title) and sends the ids beside the note, so the note's own content doesn't change. A connection limited to some folders gets no title lookups.
- **Typing `[[` offers notes to link to**, by title, with the folder each is in. Enter, Tab or a click makes the link; `[[a full title]]` does too; Escape closes the menu. The View asks through `garden_load_editor` (`find`), so the titles arrive in `_meta`, where the model doesn't read them. At save the View says which note a new link leads to and the server builds the link itself, after checking owner and folder limits again. Left out: templates, shortcuts, secrets, and chats unless the connection may read them. Thinketh's menu also offers database rows, headings and passages (`[[Title#`); this one doesn't.
- **A web or email address becomes a link as it is typed**, with or without `https://`. Before this only full addresses did, because the address check refused `google.com`. File names such as `README.md` are left alone (Thinketh's own editor links them). Known gap in both editors, from TipTap: an address with a full stop or comma straight after it isn't linked.
- **An address pasted over selected words links those words.** TipTap does this in both editors and it already worked; it is now documented (`tiptap-extensions.md`) and tested here. One case was broken: an `ftp://` address pasted that way made every save fail. It now replaces the words as plain text.
- **Headings fold** with the app's own `HeadingFold`, which gained one option, `anchorIds` (default on, so the app is unchanged). Here it is off: a heading called "Status" would have taken the id of the editor's own status line. As in the app, folding is saved with the note, and the triangle has no keyboard equivalent.
- **A fix in Thinketh's own editor came with this.** Any change arriving from elsewhere (another tab, an AI edit, this editor) reopened every folded section in an open tab, because collaboration replaces the whole document and the fold guard took that for an edit everywhere. The guard now compares the documents, so only a folded section that changed opens.
- Merging looks inside callouts and tables. Different cells combine. The same cell, or rows and columns that moved, ask.
- A single block over 90,000 characters of JSON stays a placeholder, because it travels whole in each save. Deleting a table makes a recovery copy.
- **Columns and tabs are written in where they are** (2027-01-02), with their own look and every setting kept. Both can be added from the toolbar. Columns: up to four, Tab goes to the next, and they stack at phone width. Tabs: add, rename (double-click, F2 or the action bar) and delete. Block Column works the same way, but can't be added here.
  - **Turning to a tab here is not saved.** Thinketh keeps the last tab in the note, so each click there is an edit. Here it would be a save per click for someone only reading. The editor opens on the note's own tab and follows it, until the person picks a tab here or puts the cursor in one. (The real-app smoke caught the version without that last part: a tab switched in Thinketh hid the one being written in, and the next words went into the other tab.)
  - Merging looks inside them. Words in different columns or tabs combine, and so do a tab's new name and new words in it. A tab switched in Thinketh is never a question. A tab deleted on one side and written in on the other is.
  - Settings that arrive from elsewhere are applied on their own (`takeSettings`). Before, a tab switched in Thinketh replaced the whole block here, and took the cursor with it.
  - `ServerTabs` gained `showContainer`, which only the app's copy had. Any edit made on the server dropped the border.
  - The View has its own copy of these nodes (`layout-nodes.ts`), because the garden's files bring the block registry and the app's stores. The gate compares attributes, defaults and HTML.
- Placeholder blocks have an "Edit in Thinketh ↗" link. Drawing formatting blocks read-only is in `BACKLOG.md`.
- **Chats are links.** Opening a note here, or showing its card, records which chat it was, for the owner only. The breadcrumb chip leads with the chat that wrote or started the note, else the last that had it open, and Links lists them all. A note made here says "Started", never "Written by": the person writes it. Rules and decisions: `CHAT-PROVENANCE-PLAN.md`, D32 and D33. `pnpm chat-links:smoke` covers it end to end.
- The View grew from 446 KB to 532 KB (163 KB compressed), most of it TipTap's table editing. No new dependency.
- **Changes made elsewhere now arrive by themselves.** Before, the editor looked only when the person clicked into it, at most every 15 seconds, so typing in Thinketh beside an open chat changed nothing in the chat. It also missed renames. Now it asks the garden (`watch.ts`):
  - every 3 seconds while either side has changed in the last two minutes, then every 10, then every 30;
  - not at all while it is scrolled out of sight or its window is hidden, after half an hour with no change, or after the chat app refuses. Returning to the editor starts it again at once;
  - not while there is unsaved typing, because the save about to go out finds the change and merges it.

  Asking is all a sandboxed View can do: it has no live connection. Thinketh stores a pause in typing after about 2 seconds, and continuous typing at least every 10, so the chat follows by a few seconds, not letter by letter.
- A connection's "last used" time is now written at most once a minute. It was a database write on every call.
- The View's address is now `note-editor.v6.html`. The earlier addresses still answer, with the current View.
- **The app and the collaboration server must be deployed together:** an older collaboration server refuses an edit to a table, callout, column or tab.

**Second exposure.** The user's message asking for these changes included a screenshot that appears to show the top of the other implementation's editor: its name, a star icon, two header actions and its colors. The changes were made from the written request and Thinketh's own assets. The request itself may have been prompted by that design, so leave these commits out of a comparison of independent work.

## Baseline

| | |
|---|---|
| Agent | Claude Code (VS Code), model Claude Opus 5.6 (`claude-opus-5-6`) |
| Starting commit | `b58c8b85dac27a3fd594ba93b0dc09a9adb47f4e`, chosen by the user as the common baseline |
| Branch | `experiment/mcp-editor-claude`, in its own worktree, clean at the start |
| Machine | macOS (Darwin 25.5.0), 24 GB RAM, Node 25.9.0, pnpm 10.25.0 |
| Isolation | own local database `dg_mcp_editor_claude`; app on port 3061 and collaboration server on 1377 or a free port |
| Constraints | no push, no deployment, no production data, so no real chat app could reach it |

## How it works

```
assistant ── garden_open_editor ──▶ garden      finds or creates the note; the reply names it, no text
chat app  ── draws ui://garden/note-editor.v1.html in a sandbox with no network access
View      ── garden_load_editor ──▶ garden      text arrives in _meta
View      ── garden_save_editor ──▶ garden      only the changed blocks, and the version they were made to
```

The two View tools are marked app-only. The View has no credential and no network access: it can only ask the chat app to call them over the person's existing connection.

### Main decisions

| Decision | Why | Considered instead |
|---|---|---|
| **Save through app-only MCP tools** | One standard path in every host, with the existing sign-in, grants and approval controls | A direct API from the View: needs a new credential in the page, CORS and a second write path, and it would sidestep the host's approval. It stays the fallback if hosts turn out to ask every time |
| **TipTap with a small schema; everything else "sealed"** | The full editor can't be bundled for a sandbox (it pulls in React and Excalidraw). A block the View can't edit becomes a labelled placeholder, and the server puts the original back on save | Markdown round trips (lossy for custom blocks); read-only notes when a custom block is present |
| **Save the changed blocks against a version** | Small requests. A save made to an old version writes nothing and returns the current note | Whole-note saves; last write wins |
| **Merge by block, ask on a real collision** | Edits in different paragraphs, or different items of a list, combine. The same paragraph changed twice asks: keep both, mine or theirs | Always asking; word-level merging, which can produce sentences nobody wrote |
| **Write where the note's truth is** | Thinketh keeps a live copy of any note opened in its editor. Those saves go through the collaboration server or not at all | Writing the database copy and letting the live one catch up: the live copy would undo it |
| **Nothing about a typing person says "AI"** | The editor's calls skip the "Claude is editing" mark and the chat stamp | Reusing the normal tool wrapper |

**Reused unchanged:** sign-in, grants, folder limits, note creation, renaming, recovery history, tag/mention/image syncing, the collaboration write path, "Open in Thinketh" links, and the packaging pattern of the flashcard and note cards.

### Saving

- It saves 1.2 s after typing stops, every 6 s during continuous typing, on focus loss, on Cmd/Ctrl+S and when the app closes the View. An idle editor sends nothing.
- One save at a time. Failures retry after 2, 6, 15 and 40 s, then it says "Save failed" and offers a button.
- If the chat app refuses a save, automatic saving pauses until the person presses Save, so it can't nag.
- "Saved" appears only after the garden confirms. For a live note the server reads the database back first, because the collaboration server logs a failed store and carries on.
- If a save may have landed but its answer was lost, and someone has since edited the same new paragraph, it asks instead of writing the paragraph twice.
- Recovery copies: one per 15 minutes of writing, plus one whenever a sealed item or more than half of the text is removed.

### Duplicates and placement

Opening with a title reuses a blank note of that name in that folder. If that note already has writing in it, the tool returns its id and asks which is wanted. Identical requests arriving together make one note. With no folder named, it creates nothing and lists the folders, which follows the garden's rule of never creating at the root. There is no `workspaceId`: notes live in folders here, and workspaces only arrange tabs.

### Security

- Every call checks the connection's token, the Write files grant, ownership, and the connection's folder limits, including trashed parent folders. Renaming also needs Organize, as elsewhere.
- Each View gets a ticket tied to one person and one note. It isn't a credential: it only stops a model from calling the app-only tools in a host that ignores that marking.
- Commented-out (private) passages reach the View only as "Private text", with none of their words.
- No database change, migration or new dependency.

## Who can see the text

| | Claude | ChatGPT | Evidence |
|---|---|---|---|
| The View and Thinketh | yes | yes | by design |
| The chat app's own servers | **yes**: saves pass through them as tool arguments, loads as `_meta` | **yes**, same | follows from using the host's connection |
| The model, during editing | not intended | not intended: `_meta` is "hidden from the model" | OpenAI documents this for `_meta`. For Claude, and for tool *arguments* in either app, no explicit guarantee was found |
| The model, when asked to look | yes, through `garden_read` | same | tested with the real server |

The View never calls `ui/update-model-context` or `ui/message`; the gate checks that the bundle doesn't contain them.

## Open decision: `destructiveHint`

The save tool is declared as a write (`readOnlyHint: false`) with `destructiveHint: false`. That follows this repo's rule for `garden_write_note`. Both vendors word the hint more broadly: Claude's review criteria ask for `true` on "tools that modify or delete data", and OpenAI's reference on tools that "may delete or overwrite user data".

- **For `false`:** a save can't overwrite a version it hasn't seen, and removed content stays in the recovery history.
- **For `true`:** it's the literal reading, and a directory review may insist. The likely cost is an approval for every autosave. In May 2026, ChatGPT users reported a prompt on each such call on web and iOS, and a block on Android.

To change it, set `annotations: DESTRUCTIVE` on `garden_save_editor` in `lib/domain/mcp/server.ts` and update the matching check in the gate.

## Verification

Labels are the brief's. **No row is "Verified in a real host".**

| Scenario | Result | How |
|---|---|---|
| Create blank or named, open, rename, reopen without duplicates | Verified through automated integration tests | real MCP server and database |
| Rich text, every toolbar format, links | Verified through a mock or simulator | real View in Chromium, fake chat app, real server and database |
| Same note in Thinketh, both editors open, words from both kept | Verified through a local development environment | production build over HTTP, real web editor, real collaboration server |
| Autosave with no AI message | Verified through a mock or simulator | as above |
| Approval prompts on autosave | **Blocked by environment limitations** | needs the real apps |
| Continuous typing, slow or lost answers, outages, offline, refusal, expired sign-in | Verified through a mock or simulator | fake chat app; the expired sign-in is a simulated 401 |
| Conflicts | Verified through automated integration tests | plus 20,000 simulated two-person sessions: no word lost, none doubled unasked |
| Recovery after the View is removed | Verified through a mock or simulator | needs the host's draft `viewState` feature; otherwise up to about 6 s of typing can be lost |
| Dark mode, 320 px width, expand, keyboard toolbar | Verified through a mock or simulator | no screen reader was tried |
| Rendering in ChatGPT and Claude | Supported by documentation but unverified | standard MCP Apps calls only |
| Hosts that can't show or edit | Verified through a mock or simulator | a link to the note; the tool's text reply works alone |
| Custom blocks and private text preserved | Verified through automated integration tests | every node and mark in the garden's schema |
| Ownership, folder limits, grants, forged tickets | Verified through automated integration tests | |
| Existing flashcards, MCP, OAuth, columns, charters, web editor | Verified through a local development environment | existing smokes, all 113 build gates, production build |

The new gate was mutation-tested with 26 deliberate breakages. It caught 21 at first. Three of the five misses were real gaps and now have tests. The other two change nothing today, because another safeguard covers each.

### Known defects and limits

- **Typing lost in Thinketh's own editor, twice in about 45 page loads, cause unknown.** In the app smoke, a sentence typed there just after the page opened never appeared. It happened before the chat side had written to the live copy, and this branch doesn't change that editor's code. It wasn't checked at the baseline commit. The smoke now records the page's state if it recurs.
- `pnpm mcp:rows:smoke` has 2 failures. It expects wording that the baseline's row-deletion approval no longer uses, in files this branch doesn't touch.
- The editor looks for changes made elsewhere when the person returns to it, not continuously. (Changed since: see [After the freeze](#after-the-freeze).)
- A note opened in Thinketh can't be emptied from the chat, because its live store refuses blank notes. The editor says so.
- No slash menu and no way to add a new internal link (`[[` was added after the freeze). Existing ones are kept and shown, and markdown shortcuts work.
- After a lost answer, "Keep both" can repeat a few unchanged paragraphs around the collision.

### Reproduce

```bash
pnpm note-editor:check
pnpm note-editor:smoke
pnpm note-editor:browser-smoke
APP_PORT=3061 pnpm note-editor:app-smoke
```

The first needs nothing. The others need a migrated **local** database and refuse any other; the browser ones need Playwright's Chromium. The last needs a production build made with `NEXT_PUBLIC_HOCUSPOCUS_URL` on a free localhost port. `SEED=101 SESSIONS=5000 pnpm note-editor:check` searches harder. After changing the View, run `pnpm note-editor:build`.

### Real-host test

Needs the branch on an HTTPS address the chat apps can reach, with its own database, plus the collaboration server from this branch. Connect with **Write files** and **Organize**. In each app:

1. Say "Open a blank Digital Garden note called Learning Philosophy". An editor should appear.
2. Type for a minute without pausing. **Write down every approval prompt**, and whether "Always allow" ends them.
3. Ask "What have I written so far?" It should call `garden_read`. Before that, ask it to repeat what is in the editor *without* using tools: it shouldn't know.
4. Press Expand, then reload the conversation. The text should still be there.
5. Open the note in Thinketh, edit the same paragraph in both, and check that the chat editor asks.
6. Repeat step 2 on the ChatGPT and Claude phone and desktop apps.

## Measurements

Local machine, headless Chromium, no internet between the parts. Real hosts will be slower.

| | |
|---|---|
| View bundle | 416 KB, 128 KB gzipped, one file |
| Open a note, to ready | 238–327 ms |
| Open a 1,500-paragraph note (3 pages) | 260–365 ms |
| Typing in that note | 4–8 ms a key |
| One autosave over HTTP, database copy | 26–29 ms median |
| One autosave over HTTP, live copy | 78–95 ms median |
| One-paragraph save in that note | about 400 characters |
| Requests during 20 s of non-stop typing | 3–6 |
| Database writes per save | 1 note row, or for a live note 2 (live document and note) |
| New dependencies | 0 |
| Production build | passes, peak 4.15 GB |

**Cost:** each save is one short function call. A live-note save may also wake the collaboration server, which sleeps when idle; that first save can take several seconds. No cost in money was measured.

## Resource usage

| | |
|---|---|
| Elapsed | about 1 h 50 min from creating the branch (15:44, 2026-12-31) |
| Output tokens | about 216,000, from the session log shortly before the end |
| Input tokens | about 19.2 million read from cache and 1.0 million written to it |
| Tool calls | about 146, of which 136 were shell commands |
| Cost in money | unavailable |
| Code added | about 4,000 lines excluding the generated bundle, a third of it tests |

## Retrospective

- **Worked well:** sealing. One rule covers every present and future custom block, and the gate fails if an editable block gains an attribute the View would lose. Keeping the save logic free of the browser let it be tested with thousands of simulated sessions.
- **Harder than expected:** lost answers. A save that landed without a reply looks like someone else's edit. Simulation found three variants of that bug that hand-written tests had missed.
- **With more time:** real-host testing first, then live updates while both editors are open, and adding internal links.
- **Decisions that matter most:** the View has no credential; saves name the version they change; "Saved" means stored.
- **Main risk:** if a host asks for approval on every autosave, the experience fails there, and the direct-API alternative must be reconsidered.

### Other garden widgets

`host.ts` (the chat-app bridge), the build script, the app-only tool pattern and the test host aren't specific to notes. A table or habit tracker would add its own View, one open tool, and load/save tools with a version check. `save-engine.ts` is tied to note blocks. The four collaboration modes map as follows: independent writing and review on request exist now; suggestions needing acceptance could reuse the merge and its question banner; collaborative editing already works at the document level through the live copy.

## Independence

The isolation rules were kept, with one accidental exposure and no effect on the work:

- A process listing, run to find my own hung test, showed one process path inside the other experiment's worktree, and nothing about what it does.
- My test assumed port 1299 was free. Another checkout's collaboration server was listening there. It rejected my test's write with a message that exists in the baseline, and a test client tried to connect.

I stopped at once, looked no further, used nothing from it and ended only my own processes. My tests now pick a free port or stop if theirs is taken. I opened no file, commit, branch or document of the other implementation.

## Sources

[MCP Apps 2026-01-26](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx) and its [draft](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/draft/apps.mdx) (`viewState`) · [OpenAI Apps SDK reference](https://developers.openai.com/apps-sdk/reference) · [MCP Apps in ChatGPT](https://developers.openai.com/apps-sdk/mcp-apps-in-chatgpt) · Claude: [getting started](https://claude.com/docs/connectors/building/mcp-apps/getting-started), [troubleshooting](https://claude.com/docs/connectors/building/mcp-apps/troubleshooting.md) (the ~150,000-character result limit, why long notes load in pages), [display modes](https://claude.com/docs/connectors/building/mcp-apps/display-modes.md). Reports of ChatGPT approval behaviour come from its developer forum, not its documentation.
