---
title: Minor enhancements 2026-W53 — flashcards
status: merged (#421); follow-up in review (#422)
last_updated: 2026-12-30
---

# Minor enhancements 2026-W53: flashcards

## #410 — Copy a direct link to a flashcard deck

**Status:** built · **Date:** 2026-12-30 · **Track:** solo · **Est.:** S–M

**Where it lives.** `extensions/flashcards/deck-link.ts`, `components/FlashcardDeckLinkOpener.tsx`,
`FlashcardsPanel.tsx`, `FlashcardDeckTree.tsx`.
**Approach.** `/content?deck=<id>` from the page's origin. The existing sign-in redirect already carries the query.
**Decisions taken on defaults.** A collapsed left panel is expanded, which saves that preference
(alternative: leave it collapsed, and the link appears to do nothing). The desktop `/open/<id>`
launcher is for content items and was not extended to decks.
**Smoke.** `- [ ] **Smoke #410:** right-click a subdeck → Copy deck link → open it in a new window → Flashcards shows that deck selected with a Review button; rename it and the same link still works`

## #413 — Read-only flashcard review metrics over MCP

**Status:** built · **Date:** 2026-12-30 · **Track:** solo · **Est.:** M

**Where it lives.** `lib/domain/flashcards/review-stats*.ts`, `garden_review_stats` in
`lib/domain/mcp/tools/flashcard-library.ts`.
**Approach.** Graded attempts only, between local midnights in a time zone the assistant passes.
**Decisions taken on defaults.** `timezone` is required because the app stores none for the user
(alternative: assume UTC, which puts evening reviews on the next day). New grant "Read flashcards",
since decks aren't in folders; folder-limited connections are refused.
**Known limit.** Attempts don't record their deck, so deck-filtered counts use each card's current
deck and say so. Exact attribution needs a nullable `deckId` column on `FlashcardReviewAttempt`.
A grade retried after a lost reply still counts twice as an event (#412); different-card counts don't.
**Smoke.** `- [ ] **Smoke #413:** on prod, rate 3 cards (one twice), ask a connected assistant how many cards you reviewed today → 3 different cards, 4 reviews`

## #414 — Move and organize flashcards and decks over MCP

**Status:** built · **Date:** 2026-12-30 · **Track:** solo · **Est.:** M+ (owner chose to build it all)

**Where it lives.** `lib/domain/flashcards/organize*.ts`, `garden_flashcard_decks` and
`garden_organize_flashcards`; the deck `PATCH` route shares the path rebuild.
**Approach.** Plan, then apply with the plan's fingerprint, in one transaction. Undo moves back only
what is still where the move put it. Nothing is merged or deleted.
**Decisions taken on defaults.** "Apply" always needs a plan, even for one card. An undo leaves a
newly created deck in place, empty.
**Smoke.** `- [ ] **Smoke #414:** on prod, ask an assistant to move two cards and one subdeck → it lists from → to before moving; due dates are unchanged; asking it to undo puts them back`

## Follow-up after #421 (owner, 2026-12-30) — PR #422

**Deck link (#410).** It now starts the review itself instead of showing a toast with a Review button.
**Ratings from the question (#412).** A rating saves at once, turns the card to its answer and waits
for Next. No reading countdown (owner: "forget the timer"), so no pause or cancel either. Clicking
the answer side does nothing. A card flipped by hand is rated as before.
**Card editing over MCP (#414).** `garden_create_flashcards`, `garden_edit_flashcard`,
`garden_delete_flashcard`; grants "Write flashcards" and "Delete flashcards". Text only: a side with
media, a list, code or a private passage is not overwritten.
**Scribe.** Every flashcard tool is in Scribe. Rule: new tools ship in Scribe (CLAUDE.md, pinned by
`scribe:guard:check`).
