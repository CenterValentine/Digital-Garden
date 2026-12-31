import "server-only";

/**
 * Moving flashcards and decks (#414): the reads and writes around
 * `organize-pure.ts`. A move only changes which deck a card is in, or where a
 * deck sits: card content, scheduling state and review history are untouched.
 *
 * Applying re-plans inside the transaction and writes only if the fingerprint
 * still matches, so a stale preview moves nothing and a batch is all or none.
 */

import { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { stripPrivateContent } from "@/lib/domain/content/private-content";
import { isTiptapDoc, summarizeFlashcardContent } from "./content";
import { planOrganize, ROOT, type OrganizePlan, type OrganizeRequest } from "./organize-pure";

type Db = Prisma.TransactionClient;

/** A card's side as a short line any reader may see: private parts removed. */
export function cardExcerpt(side: unknown, maxLength = 80): string {
  const visible = isTiptapDoc(side) ? stripPrivateContent(side) : side;
  return summarizeFlashcardContent(visible, maxLength) || "(no text)";
}

/**
 * After a deck's path changes, rewrite the same prefix on every deck inside it.
 * Shared with the deck PATCH route.
 */
export async function rebaseDeckPaths(db: Db, ownerId: string, oldPath: string, newPath: string): Promise<void> {
  const descendants = await db.flashcardDeck.findMany({
    where: { ownerId, path: { startsWith: `${oldPath}/` }, deletedAt: null },
    select: { id: true, path: true },
  });
  for (const deck of descendants) {
    await db.flashcardDeck.update({
      where: { id: deck.id },
      data: { path: `${newPath}${deck.path.slice(oldPath.length)}` },
    });
  }
}

async function loadPlan(db: Db, userId: string, request: OrganizeRequest): Promise<OrganizePlan> {
  const [decks, cards] = await Promise.all([
    db.flashcardDeck.findMany({
      where: { ownerId: userId },
      select: { id: true, parentDeckId: true, name: true, slug: true, path: true, deletedAt: true },
    }),
    request.cardIds?.length
      ? db.flashcard.findMany({
          where: { ownerId: userId, id: { in: request.cardIds }, deletedAt: null },
          select: { id: true, deckId: true },
        })
      : Promise.resolve([]),
  ]);
  return planOrganize(request, decks, cards);
}

export interface MovePreview {
  plan: OrganizePlan;
  /** Card id → its front, for the cards that would move. */
  fronts: Map<string, string>;
  /** Cloze cards from the same source that this move would leave behind. */
  siblingsLeftBehind: number;
}

export async function previewFlashcardMove(userId: string, request: OrganizeRequest): Promise<MovePreview> {
  const plan = await loadPlan(prisma, userId, request);
  const ids = plan.kind === "cards" ? plan.moves.map((m) => m.id) : [];
  const cards = ids.length
    ? await prisma.flashcard.findMany({
        where: { ownerId: userId, id: { in: ids } },
        select: { id: true, frontContent: true, noteId: true },
      })
    : [];
  const noteIds = [...new Set(cards.map((c) => c.noteId).filter((n): n is string => Boolean(n)))];
  const siblingsLeftBehind = noteIds.length
    ? await prisma.flashcard.count({
        where: { ownerId: userId, deletedAt: null, noteId: { in: noteIds }, id: { notIn: request.cardIds ?? [] } },
      })
    : 0;
  return {
    plan,
    fronts: new Map(cards.map((c) => [c.id, cardExcerpt(c.frontContent)])),
    siblingsLeftBehind,
  };
}

export interface MoveOutcome {
  status: "moved" | "unchanged" | "refused" | "stale";
  plan: OrganizePlan;
  createdDeckId?: string;
  /** Requests that put everything back, one per place it came from. */
  undo: OrganizeRequest[];
}

/** Thrown to roll the transaction back when a row changed under the plan. */
class StalePlan extends Error {}

function undoRequests(plan: OrganizePlan, destinationId: string | null): OrganizeRequest[] {
  const byOrigin = new Map<string, string[]>();
  for (const move of plan.moves) {
    const origin = move.fromDeckId ?? ROOT;
    byOrigin.set(origin, [...(byOrigin.get(origin) ?? []), move.id]);
  }
  const onlyIfIn = destinationId ?? ROOT;
  return [...byOrigin].map(([to, ids]) =>
    plan.kind === "cards" ? { cardIds: ids, to, onlyIfIn } : { deckIds: ids, to, onlyIfIn },
  );
}

async function write(db: Db, userId: string, plan: OrganizePlan): Promise<{ destinationId: string | null; createdDeckId?: string }> {
  let destinationId = plan.destinationId;
  let createdDeckId: string | undefined;
  if (plan.createDeck) {
    const created = await db.flashcardDeck.create({
      data: { ownerId: userId, ...plan.createDeck },
      select: { id: true },
    });
    createdDeckId = destinationId = created.id;
  }

  if (plan.kind === "cards") {
    const bySource = new Map<string, string[]>();
    for (const move of plan.moves) {
      bySource.set(move.fromDeckId!, [...(bySource.get(move.fromDeckId!) ?? []), move.id]);
    }
    for (const [from, ids] of bySource) {
      const moved = await db.flashcard.updateMany({
        where: { ownerId: userId, id: { in: ids }, deckId: from, deletedAt: null },
        data: { deckId: destinationId! },
      });
      if (moved.count !== ids.length) throw new StalePlan();
    }
  } else {
    for (const move of plan.moves) {
      const moved = await db.flashcardDeck.updateMany({
        where: { id: move.id, ownerId: userId, parentDeckId: move.fromDeckId, path: move.fromPath, deletedAt: null },
        data: { parentDeckId: destinationId, path: move.toPath },
      });
      if (moved.count !== 1) throw new StalePlan();
      await rebaseDeckPaths(db, userId, move.fromPath, move.toPath);
    }
  }
  return { destinationId, createdDeckId };
}

export async function applyFlashcardMove(
  userId: string,
  request: OrganizeRequest,
  fingerprint: string,
): Promise<MoveOutcome> {
  let plan: OrganizePlan | undefined;
  try {
    return await prisma.$transaction(
      async (tx): Promise<MoveOutcome> => {
        plan = await loadPlan(tx, userId, request);
        if (plan.refusal) return { status: "refused", plan, undo: [] };
        // Checked before the fingerprint: repeating a call that worked is safe.
        if (plan.moves.length === 0) return { status: "unchanged", plan, undo: [] };
        if (plan.fingerprint !== fingerprint) return { status: "stale", plan, undo: [] };
        const { destinationId, createdDeckId } = await write(tx, userId, plan);
        return { status: "moved", plan, createdDeckId, undo: undoRequests(plan, destinationId) };
      },
      { timeout: 20_000 },
    );
  } catch (error) {
    const raced =
      error instanceof StalePlan ||
      (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002");
    if (raced && plan) return { status: "stale", plan, undo: [] };
    throw error;
  }
}
