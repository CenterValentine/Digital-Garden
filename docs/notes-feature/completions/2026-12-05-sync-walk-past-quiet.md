---
date: 2026-12-05
order: 1
---

**December 5, 2026** *(branch `fix/sync-walk-past-quiet`; full build green)* — **My Garden's first walk no longer stops when the garden is quiet.** After #337 deployed, My Garden was blank: 106 items had arrived, none of them under the root. The feed's "nothing changed" shortcut checked only whether the garden had changed since the client's token, not whether the client had finished walking. Page 1 handed back a token, the next page sent it, the garden was quiet, so the server answered "nothing changed". The walk stopped at seq 225 of 1996 (production, read-only), before any top-level folder. A cursor from a page that reaches the end now ends in `.c`, and only a marked cursor may take the shortcut. A cursor issued before the mark gets one real read, so a Mac already stuck resumes on its next pull with no reset (`pnpm sync:check`, mutation-tested; a forced multi-page local walk marks only its last cursor). The page budget drops to 8 s so a cold page fits the 30 s timeout of extensions already installed. Server-only. Pending owner: after deploy, open My Garden in Finder (or run `garden-fp --signal`) so the extension pulls.
