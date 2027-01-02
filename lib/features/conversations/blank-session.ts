/**
 * One blank Scribe session at most.
 *
 * Opening Scribe after a long gap, the rail's "New session", a second tab, a
 * second device: each of them asks the server for "a session", and a blank one
 * nobody has written in yet answers all of them. Without this, every open after
 * the idle gap added another "Untitled session" next to the unused one.
 *
 * It lives at the server's create seam rather than in the sheet because that is
 * the one place every caller passes through, and the sheet cannot tell a blank
 * session from a used one: the wire's `lastMessageAt` is filled in from
 * `updatedAt` when the column is null (`toSummary`).
 *
 * Pure (no Prisma) so `pnpm scribe:check` can pin both halves.
 */

import { OWNER_CONVERSATION } from "./owner-scope";
import type { CreateConversationInput } from "./types";

/**
 * A request for "a Scribe session" with nothing in it. A create that seeds a
 * message, names a title, hangs off a parent, targets a folder or carries
 * attachments is asking for something specific and never reuses a blank.
 */
export function isBareScribeCreate(input: CreateConversationInput): boolean {
  return (
    input.kind === "scribe" &&
    !input.seedMessage &&
    !input.title &&
    !input.parentConversationId &&
    !input.targetFolderId &&
    !(input.snapshotContentNodeIds && input.snapshotContentNodeIds.length > 0) &&
    !input.originContentNodeId &&
    !input.fromContentNodeId
  );
}

/**
 * Which row is "blank": a live Scribe session of the caller's own, with no
 * message ever written (`lastMessageAt` stays null until the first one) and no
 * title (a title is set by a turn or by the person, and either means it was
 * used). Hits the `[ownerId, kind, lastMessageAt]` index.
 */
export function blankScribeWhere(userId: string) {
  return {
    ...OWNER_CONVERSATION,
    ownerId: userId,
    kind: "scribe" as const,
    deletedAt: null,
    lastMessageAt: null,
    title: null,
    parentConversationId: null,
  };
}
