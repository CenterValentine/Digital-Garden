import "server-only";

/**
 * `garden_create_flashcards`, `garden_edit_flashcard` and
 * `garden_delete_flashcard`. Scribe gets all three through its MCP bridge.
 *
 * Cards go into a deck that already exists. An edit replaces only the sides it
 * is given, with plain text, and refuses a side text would damage
 * (`card-edit-pure.ts`). Delete is the app's soft delete and can be restored.
 */

import type { z } from "zod";
import { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { textReplaceRefusal } from "@/lib/domain/flashcards/card-edit-pure";
import {
  createTextTiptapDoc,
  extractPlainTextFromTiptap,
  sanitizeFlashcardLabel,
} from "@/lib/domain/flashcards/content";
import { cardExcerpt } from "@/lib/domain/flashcards/organize-service";
import type { McpPrincipal } from "../auth";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import type { createFlashcardsInput, deleteFlashcardInput, editFlashcardInput } from "../schemas";
import { notify } from "./organize";

const FOLDER_LIMITED =
  "This connection is limited to certain folders, and flashcard decks aren't in folders, so nothing was changed.";
const NO_REQUEST = "This runs only on the user's request: put what they asked, in their words, in userRequest.";

const count = (n: number) => `${n} card${n === 1 ? "" : "s"}`;
const asJson = (doc: unknown) => doc as Prisma.InputJsonValue;
const sameText = (front: string, back: string) => `${front.trim()}\u0000${back.trim()}`;

function guard(scope: McpScope, userRequest: string): McpToolResult | null {
  if (!scope.wholeGarden) return refuse(FOLDER_LIMITED);
  return userRequest.trim() ? null : refuse(NO_REQUEST);
}

export async function createFlashcardsForAi(
  scope: McpScope,
  principal: McpPrincipal,
  args: z.infer<typeof createFlashcardsInput>,
): Promise<McpToolResult> {
  try {
    const refused = guard(scope, args.userRequest);
    if (refused) return refused;
    if (args.cards.length === 0 || args.cards.length > 50) return refuse("Send 1 to 50 cards. Nothing was created.");
    const blank = args.cards.findIndex((c) => !c.front.trim() || !c.back.trim());
    if (blank >= 0) return refuse(`Card ${blank + 1} is missing its front or back. Nothing was created.`);

    const ownerId = scope.userId;
    const deck = await prisma.flashcardDeck.findFirst({
      where: { id: args.deckId, ownerId, deletedAt: null },
      select: { id: true, path: true },
    });
    if (!deck) return refuse(`There is no deck ${args.deckId}. Get ids from garden_flashcard_decks. Nothing was created.`);

    // A repeated call must not fill the deck with twins.
    const existing = await prisma.flashcard.findMany({
      where: { ownerId, deckId: deck.id, deletedAt: null },
      select: { frontContent: true, backContent: true },
    });
    const seen = new Set(
      existing.map((c) => sameText(extractPlainTextFromTiptap(c.frontContent), extractPlainTextFromTiptap(c.backContent))),
    );
    const fresh = args.cards.filter((c) => {
      const key = sameText(c.front, c.back);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const skipped = args.cards.length - fresh.length;

    const created = await prisma.$transaction(
      fresh.map((c) =>
        prisma.flashcard.create({
          data: {
            ownerId,
            deckId: deck.id,
            frontLabel: sanitizeFlashcardLabel(c.frontLabel, "Question"),
            backLabel: sanitizeFlashcardLabel(c.backLabel, "Answer"),
            frontContent: asJson(createTextTiptapDoc(c.front)),
            backContent: asJson(createTextTiptapDoc(c.back)),
            isFrontRichText: false,
          },
          select: { id: true, frontContent: true },
        }),
      ),
    );

    const text = [
      `Added ${count(created.length)} to ${deck.path}.`,
      ...(skipped ? [`${count(skipped)} already in that deck with the same text, so not added again.`] : []),
      ...created.map((c) => `- ${c.id} · ${cardExcerpt(c.frontContent)}`),
    ].join("\n");
    await notify(scope, principal, `AI added ${count(created.length)}`, args.userRequest, {
      changed: created.length,
      text: `Added ${count(created.length)} to ${deck.path}.`,
    });
    return ok(text, { status: "created", deckId: deck.id, cardIds: created.map((c) => c.id), skipped });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:create_flashcards_caught", summary: "garden_create_flashcards failed", error });
    return internalError("garden_create_flashcards", error, Object.keys(args));
  }
}

export async function editFlashcardForAi(
  scope: McpScope,
  principal: McpPrincipal,
  args: z.infer<typeof editFlashcardInput>,
): Promise<McpToolResult> {
  try {
    const refused = guard(scope, args.userRequest);
    if (refused) return refused;
    const { front, back, frontLabel, backLabel } = args;
    if ([front, back, frontLabel, backLabel].every((v) => v === undefined)) {
      return refuse("Nothing to change: send front, back, frontLabel or backLabel.");
    }
    if (front?.trim() === "" || back?.trim() === "") return refuse("A side can't be empty. Nothing was changed.");

    const card = await prisma.flashcard.findFirst({
      where: { id: args.cardId, ownerId: scope.userId, deletedAt: null },
      select: { id: true, frontContent: true, backContent: true, frontLabel: true, backLabel: true },
    });
    if (!card) return refuse(`There is no card ${args.cardId}. Nothing was changed.`);

    for (const [name, next, current] of [
      ["front", front, card.frontContent],
      ["back", back, card.backContent],
    ] as const) {
      const why = next === undefined ? null : textReplaceRefusal(current);
      if (why) return refuse(`The ${name} of this card ${why}, so it wasn't overwritten. Nothing was changed; the user can edit it in Flashcards.`);
    }

    const data: Prisma.FlashcardUpdateInput = {};
    const before: Record<string, string> = {};
    if (front !== undefined) {
      data.frontContent = asJson(createTextTiptapDoc(front));
      before.front = extractPlainTextFromTiptap(card.frontContent);
    }
    if (back !== undefined) {
      data.backContent = asJson(createTextTiptapDoc(back));
      before.back = extractPlainTextFromTiptap(card.backContent);
    }
    if (frontLabel !== undefined) {
      data.frontLabel = sanitizeFlashcardLabel(frontLabel, "Question");
      before.frontLabel = card.frontLabel;
    }
    if (backLabel !== undefined) {
      data.backLabel = sanitizeFlashcardLabel(backLabel, "Answer");
      before.backLabel = card.backLabel;
    }
    await prisma.flashcard.update({ where: { id: card.id }, data });

    const changed = Object.keys(before).join(", ");
    await notify(scope, principal, "AI edited a flashcard", args.userRequest, { changed: 1, text: `Changed its ${changed}.` });
    return ok(
      `Changed the ${changed} of card ${card.id}. Schedule and review history are unchanged.\nTo undo, call garden_edit_flashcard with: ${JSON.stringify({ cardId: card.id, ...before })}`,
      { status: "edited", cardId: card.id, before },
    );
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:edit_flashcard_caught", summary: "garden_edit_flashcard failed", error });
    return internalError("garden_edit_flashcard", error, Object.keys(args));
  }
}

export async function deleteFlashcardForAi(
  scope: McpScope,
  principal: McpPrincipal,
  args: z.infer<typeof deleteFlashcardInput>,
): Promise<McpToolResult> {
  try {
    const refused = guard(scope, args.userRequest);
    if (refused) return refused;
    const restore = args.restore === true;
    const card = await prisma.flashcard.findFirst({
      where: { id: args.cardId, ownerId: scope.userId, deletedAt: restore ? { not: null } : null },
      select: { id: true, frontContent: true, deck: { select: { path: true, deletedAt: true } } },
    });
    if (!card) return refuse(`There is no ${restore ? "deleted " : ""}card ${args.cardId}. Nothing was changed.`);
    if (restore && card.deck?.deletedAt) {
      return refuse("That card's deck was deleted, so it would come back nowhere. Nothing was changed.");
    }
    await prisma.flashcard.update({ where: { id: card.id }, data: { deletedAt: restore ? null : new Date() } });

    const front = cardExcerpt(card.frontContent);
    const done = `${restore ? "Restored" : "Deleted"} "${front}"${card.deck ? ` in ${card.deck.path}` : ""}.`;
    await notify(scope, principal, `AI ${restore ? "restored" : "deleted"} a flashcard`, args.userRequest, { changed: 1, text: done });
    return ok(
      restore ? done : `${done}\nTo undo, call garden_delete_flashcard with cardId "${card.id}" and restore true.`,
      { status: restore ? "restored" : "deleted", cardId: card.id },
    );
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:delete_flashcard_caught", summary: "garden_delete_flashcard failed", error });
    return internalError("garden_delete_flashcard", error, Object.keys(args));
  }
}
