/**
 * Moving flashcards and decks (#414), the pure half: given the user's decks and
 * the cards named, what would move where, or why nothing may. Planning and
 * applying both go through `planOrganize`, so a preview can't promise a move
 * the write would judge differently.
 */

import { stableHash } from "@/lib/core/stable-hash";
import { slugifyDeckName } from "./api";

export const MAX_CARDS_PER_MOVE = 200;
export const MAX_DECKS_PER_MOVE = 20;
export const ROOT = "root";

/** Every deck of the user's, soft-deleted ones too: their paths are still taken. */
export interface DeckRow {
  id: string;
  parentDeckId: string | null;
  name: string;
  slug: string;
  path: string;
  deletedAt: Date | null;
}

/** A live card of the user's. */
export interface CardRow {
  id: string;
  deckId: string;
}

export interface OrganizeRequest {
  cardIds?: string[];
  deckIds?: string[];
  /** Destination deck id, or "root". */
  to: string;
  /** Create this deck under `to` and move into it. */
  newDeckName?: string;
  /** Move only what is directly in this deck (or "root") right now. Undo uses it. */
  onlyIfIn?: string;
}

export interface PlannedMove {
  id: string;
  /** Cards: the deck it leaves. Decks: the parent it leaves (null = top level). */
  fromDeckId: string | null;
  fromPath: string;
  toPath: string;
}

export interface NewDeck {
  name: string;
  slug: string;
  path: string;
  parentDeckId: string | null;
}

export interface OrganizePlan {
  /** Present = nothing may move, and why. */
  refusal?: string;
  kind: "cards" | "decks";
  moves: PlannedMove[];
  /** Already at the destination, so not moved again. */
  alreadyThere: string[];
  /** Left where they are because `onlyIfIn` no longer matches. */
  skipped: string[];
  createDeck?: NewDeck;
  /** `id` is null for the top level and for a deck not created yet. */
  destinationId: string | null;
  destinationPath: string;
  /** Changes whenever what the plan would do changes. */
  fingerprint: string;
}

/** A deck's materialized path under a parent. */
export function composeDeckPath(parentPath: string | null, slug: string): string {
  if (!parentPath) return slug;
  return `${parentPath}/${slug.split("/").at(-1) ?? slug}`;
}

/** Is `deckId` the deck `ancestorId`, or somewhere inside it? */
export function isWithin(
  byId: ReadonlyMap<string, Pick<DeckRow, "parentDeckId">>,
  deckId: string,
  ancestorId: string,
): boolean {
  const seen = new Set<string>();
  let current: string | null = deckId;
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = byId.get(current)?.parentDeckId ?? null;
  }
  return false;
}

const shownParent = (deck: DeckRow | undefined) => deck?.path ?? "(top level)";

export function planOrganize(
  request: OrganizeRequest,
  decks: DeckRow[],
  cards: CardRow[],
): OrganizePlan {
  const cardIds = [...new Set(request.cardIds ?? [])];
  const deckIds = [...new Set(request.deckIds ?? [])];
  const kind: OrganizePlan["kind"] = deckIds.length ? "decks" : "cards";
  const plan: OrganizePlan = {
    kind,
    moves: [],
    alreadyThere: [],
    skipped: [],
    destinationId: null,
    destinationPath: "",
    fingerprint: "",
  };
  const refuse = (refusal: string): OrganizePlan => ({ ...plan, moves: [], createDeck: undefined, refusal });

  if (cardIds.length > 0 === deckIds.length > 0) {
    return refuse("Name either cardIds or deckIds, and at least one of them.");
  }
  if (cardIds.length > MAX_CARDS_PER_MOVE) return refuse(`At most ${MAX_CARDS_PER_MOVE} cards per call.`);
  if (deckIds.length > MAX_DECKS_PER_MOVE) return refuse(`At most ${MAX_DECKS_PER_MOVE} decks per call.`);

  const byId = new Map(decks.map((d) => [d.id, d]));
  const live = (id: string) => {
    const deck = byId.get(id);
    return deck && !deck.deletedAt ? deck : undefined;
  };

  // ── the destination ─────────────────────────────────────────────────
  let parent: DeckRow | undefined;
  if (request.to !== ROOT) {
    parent = live(request.to);
    if (!parent) return refuse(`There is no deck ${request.to} to move into.`);
  }
  plan.destinationId = parent?.id ?? null;
  plan.destinationPath = shownParent(parent);

  const name = request.newDeckName?.trim().slice(0, 120);
  if (request.newDeckName !== undefined && !name) return refuse("newDeckName is empty.");
  if (name) {
    const slug = slugifyDeckName(name);
    if (!slug) return refuse(`"${name}" has no letters or digits to name a deck with.`);
    const path = composeDeckPath(parent?.path ?? null, slug);
    const taken = decks.find(
      (d) => d.path === path || (d.parentDeckId === (parent?.id ?? null) && d.name.toLowerCase() === name.toLowerCase()),
    );
    if (taken) {
      // A retry of a call that already created it and moved in: nothing to do.
      const done =
        !taken.deletedAt &&
        (kind === "cards"
          ? cardIds.every((id) => cards.find((c) => c.id === id)?.deckId === taken.id)
          : deckIds.every((id) => byId.get(id)?.parentDeckId === taken.id));
      if (done) {
        return { ...plan, alreadyThere: kind === "cards" ? cardIds : deckIds, destinationId: taken.id, destinationPath: taken.path };
      }
      return refuse(
        taken.deletedAt
          ? `A deleted deck still holds the name "${name}" there. Choose another name.`
          : `A deck "${taken.path}" already exists (${taken.id}). Pass that id as "to" instead of newDeckName.`,
      );
    }
    plan.createDeck = { name, slug, path, parentDeckId: parent?.id ?? null };
    plan.destinationId = null;
    plan.destinationPath = path;
  }

  // ── what moves ──────────────────────────────────────────────────────
  if (kind === "cards") {
    if (!parent && !plan.createDeck) return refuse('A card must be in a deck: give a deck id as "to".');
    const cardById = new Map(cards.map((c) => [c.id, c]));
    const missing = cardIds.filter((id) => !cardById.has(id));
    if (missing.length) return refuse(`No such card: ${missing.slice(0, 5).join(", ")}. Nothing was moved.`);
    for (const id of cardIds) {
      const from = cardById.get(id)!.deckId;
      if (request.onlyIfIn && from !== request.onlyIfIn) plan.skipped.push(id);
      else if (!plan.createDeck && from === parent!.id) plan.alreadyThere.push(id);
      else plan.moves.push({ id, fromDeckId: from, fromPath: byId.get(from)?.path ?? from, toPath: plan.destinationPath });
    }
  } else {
    const missing = deckIds.filter((id) => !live(id));
    if (missing.length) return refuse(`No such deck: ${missing.join(", ")}. Nothing was moved.`);
    for (const id of deckIds) {
      const inside = deckIds.find((other) => other !== id && isWithin(byId, id, other));
      if (inside) return refuse(`"${byId.get(id)!.path}" is inside "${byId.get(inside)!.path}"; move only the outer one.`);
      if (parent && isWithin(byId, parent.id, id)) {
        return refuse(`"${byId.get(id)!.path}" can't go inside itself or one of its own subdecks.`);
      }
    }

    const destinationParentId = plan.createDeck ? undefined : (parent?.id ?? null);
    for (const id of deckIds) {
      const deck = byId.get(id)!;
      if (request.onlyIfIn && (deck.parentDeckId ?? ROOT) !== request.onlyIfIn) {
        plan.skipped.push(id);
      } else if (deck.parentDeckId === destinationParentId) {
        plan.alreadyThere.push(id);
      } else {
        const base = plan.createDeck ? plan.createDeck.path : (parent?.path ?? null);
        plan.moves.push({
          id,
          fromDeckId: deck.parentDeckId,
          fromPath: deck.path,
          toPath: composeDeckPath(base, deck.slug),
        });
      }
    }

    // Every path the move would write must be free. A collision refuses the
    // whole move: decks are never merged.
    const moving = new Set(plan.moves.map((m) => m.id));
    const inMovedTree = (d: DeckRow) => plan.moves.some((m) => isWithin(byId, d.id, m.id));
    const taken = new Set(decks.filter((d) => !inMovedTree(d)).map((d) => d.path));
    if (plan.createDeck) taken.add(plan.createDeck.path);
    for (const move of plan.moves) {
      const deck = byId.get(move.id)!;
      const sibling = decks.find(
        (d) =>
          !moving.has(d.id) &&
          !plan.createDeck &&
          d.parentDeckId === (parent?.id ?? null) &&
          d.name.toLowerCase() === deck.name.toLowerCase(),
      );
      if (sibling) {
        return refuse(
          `${sibling.deletedAt ? "A deleted deck still holds the name" : "There is already a deck named"} "${deck.name}" in ${plan.destinationPath}.`,
        );
      }
      const tails = decks
        .filter((d) => !d.deletedAt && isWithin(byId, d.id, move.id))
        .map((d) => d.path.slice(deck.path.length));
      for (const tail of tails) {
        const path = `${move.toPath}${tail}`;
        if (taken.has(path)) return refuse(`The path "${path}" is already taken. Nothing was moved.`);
        taken.add(path);
      }
    }
  }

  plan.fingerprint = stableHash({
    kind,
    to: request.to,
    create: plan.createDeck?.path ?? null,
    moves: [...plan.moves].sort((a, b) => a.id.localeCompare(b.id)),
  }).slice(0, 16);
  return plan;
}
