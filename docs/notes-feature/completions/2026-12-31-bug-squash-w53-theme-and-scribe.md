---
date: 2026-12-31
branch: fix/bug-squash-2026-W53
---

**December 31, 2026** *(branch `fix/bug-squash-2026-W53`, the standing bug-squash PR #418; no migration, no TipTap change, no Hocuspocus redeploy, no desktop rebuild)* — two owner-reported fixes added to the PR after its rebase onto `main`. Neither has an issue; each has an unticked smoke line in the PR for the owner.

**Fixed — flashcards follow the design theme.** The Flashcards sidebar painted a fixed blue-slate (`dark:bg-[#1a2530]`) over the theme's ground; 18 fixed slate backgrounds in 7 files (`extensions/flashcards/components/`) now come from palette roles: no background on the panel root (as People and Workflows), `surface-overlay` on dialogs, the review overlay, menus and footers, `surface-raised` on the card face and in-note embeds, `surface-sunken` on the deck picker's inputs.

**Fixed — Scribe no longer stacks unused sessions.** After 8 hours idle the sheet replaced the active session even when nobody had written in it, so each open added another "Untitled session". `createConversation` now answers a bare Scribe create with the caller's newest blank session (`lib/features/conversations/blank-session.ts`; live, no message ever, no title, not a child, not a demo's), which also covers the rail's "New session" and a second tab. The sheet shows no "New session · N h idle" line when the session it gets back is the one it was leaving.

**Gates that ran, on the final tree:** `pnpm typecheck`, `scribe:check` (new assertions for both rules and the wiring, seven mutations all killed), `scribe:guard:check`, `demos:gateway:check`, `palettes:check`, `regions:check`, `contrast:check`, `census:coverage:check`, and ESLint on every touched file (the flashcards files carry the same 7 warnings as before).

**What was not exercised.** Neither fix was looked at in a browser, and the Scribe query was not run against a database; the owner's smoke lines cover both. `pnpm build` was not run locally (CI builds it).

**Not done, on purpose.** The flashcards files are not added to `MIGRATED_REGIONS` (they still use `dark:` text pairs); two input fills and the same slate in other areas (People dialogs, diagram toolbars, `DeckPathField`) are unchanged. "Create no session until the first message" was weighed and left: it needs the chat to compose without a conversation id. Existing duplicate sessions stay until deleted.
