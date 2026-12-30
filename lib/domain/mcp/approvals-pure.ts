/**
 * Approvals (MCP-APPS-PLAN §3): one record per decision the garden needs from
 * a human, made on the garden's own page — `/approve/<id>` — because the AI
 * client may not be able to ask (ChatGPT cannot show an elicitation) and
 * because the AI wrote the request, so the words a person decides on must come
 * from the garden, not from it.
 *
 * Short-lived Redis state, not a table. Four properties are the whole point:
 *
 *   - BOUND. A record belongs to one user, one MCP token, one kind of action
 *     and one subject (a hash of exactly what it covers). An approval for
 *     rows A and B can never delete row C, and another token can never use it.
 *   - SINGLE USE. Consumption removes the record; only one caller can win it.
 *   - EXPIRING. Fifteen minutes from the request, whatever happens.
 *   - DECIDED BY THE ACCOUNT HOLDER. Only the signed-in owner of the record
 *     can approve or decline; the actor is checked before anything is
 *     revealed, and no MCP tool decides.
 *
 * Pure (node:crypto only) so `pnpm mcp:approvals:check` can run every branch.
 */

import { createHash, randomBytes } from "node:crypto";

export const APPROVAL_TTL_SECONDS = 15 * 60;
export const MAX_REASON_CHARS = 240;
export const MAX_SUMMARY_CHARS = 200;
export const MAX_LINE_CHARS = 100;
export const MAX_LINES = 10;
export const MAX_CLIENT_CHARS = 60;

/**
 * What can be approved: deleting rows the user wrote, moving their items to the
 * trash, and one exact tool call Scribe asked about (lib/domain/ai/scribe/guard.ts).
 */
export const APPROVAL_KINDS = ["delete-rows", "trash-items", "scribe-action"] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export type ApprovalState = "pending" | "approved" | "declined";
/** `expired` is never stored: it is what a stored record becomes with time. */
export type ApprovalStatus = ApprovalState | "expired";

export interface ApprovalRecord {
  id: string;
  userId: string;
  tokenId: string;
  kind: ApprovalKind;
  /** What the approval covers — see `subjectHash`. */
  subjectHash: string;
  /** Built by the garden from facts it read; never the AI's words. */
  summary: string;
  /** What the request touches, one short server-read line each. */
  lines: string[];
  /** The AI's own stated reason. The page shows it quoted and attributed. */
  reason: string;
  /** The token's name ("ChatGPT"); never a person. */
  client: string;
  /** The item the request is about, so the page can offer to open it. */
  openId?: string;
  createdAt: string;
  expiresAt: string;
  state: ApprovalState;
  decidedAt?: string;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;

/** 144 bits, URL-safe. The link carries no other secret (§3.4). */
export function newApprovalId(): string {
  return randomBytes(18).toString("base64url");
}

/** Anything else is rejected before it can become part of a Redis key. */
export function isApprovalId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

/**
 * Identifies exactly what an approval covers: the kind plus the set of ids,
 * order-independent. The same rows asked twice are the same subject; one row
 * more or less is another.
 */
export function subjectHash(kind: ApprovalKind, parts: readonly string[]): string {
  return createHash("sha256").update(`${kind}\n${[...parts].sort().join("\n")}`).digest("hex").slice(0, 32);
}

function clean(text: string | undefined, max: number): string {
  // Control characters and runs of whitespace go: nothing in a stored line can
  // reshape the page or the sentence an agent reads back.
  const flat = (text ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export interface NewApproval {
  id: string;
  userId: string;
  tokenId: string;
  kind: ApprovalKind;
  subject: readonly string[];
  summary: string;
  lines?: readonly string[];
  reason?: string;
  client?: string;
  openId?: string;
}

export function buildApproval(input: NewApproval, now: Date): ApprovalRecord {
  const lines = (input.lines ?? []).map((l) => clean(l, MAX_LINE_CHARS)).filter(Boolean).slice(0, MAX_LINES);
  return {
    id: input.id,
    userId: input.userId,
    tokenId: input.tokenId,
    kind: input.kind,
    subjectHash: subjectHash(input.kind, input.subject),
    summary: clean(input.summary, MAX_SUMMARY_CHARS),
    lines,
    reason: clean(input.reason, MAX_REASON_CHARS),
    client: clean(input.client, MAX_CLIENT_CHARS) || "An AI",
    ...(input.openId ? { openId: input.openId } : {}),
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + APPROVAL_TTL_SECONDS * 1000).toISOString(),
    state: "pending",
  };
}

/** Time wins over state: an expired record is expired, whatever it says. */
export function approvalStatus(record: ApprovalRecord, now: Date): ApprovalStatus {
  if (new Date(record.expiresAt).getTime() <= now.getTime()) return "expired";
  return record.state;
}

/** Whole seconds a record still has to live (at least 1, so a store never gets 0). */
export function remainingSeconds(record: ApprovalRecord, now: Date): number {
  return Math.max(1, Math.ceil((new Date(record.expiresAt).getTime() - now.getTime()) / 1000));
}

export type DecisionRefusal = "not-yours" | "expired" | "already-decided";

export interface DecisionOutcome {
  record?: ApprovalRecord;
  refusal?: DecisionRefusal;
}

/**
 * A person's decision. The actor is checked FIRST: someone who isn't the
 * record's owner learns nothing about its state, only that it isn't theirs.
 */
export function decideApproval(record: ApprovalRecord, decision: "approve" | "decline", actorUserId: string, now: Date): DecisionOutcome {
  if (!actorUserId || actorUserId !== record.userId) return { refusal: "not-yours" };
  const status = approvalStatus(record, now);
  if (status === "expired") return { refusal: "expired" };
  if (status !== "pending") return { refusal: "already-decided" };
  return { record: { ...record, state: decision === "approve" ? "approved" : "declined", decidedAt: now.toISOString() } };
}

export interface ApprovalWanted {
  userId: string;
  tokenId: string;
  kind: ApprovalKind;
  subjectHash: string;
}

export type ConsumeVerdict = "ok" | "pending" | "declined" | "expired" | "mismatch";

/**
 * May a tool call spend this record? Every binding is checked before the
 * state, so a record for another user, token, kind or subject says nothing
 * about itself.
 */
export function checkConsume(record: ApprovalRecord, wanted: ApprovalWanted, now: Date): ConsumeVerdict {
  if (record.userId !== wanted.userId || record.tokenId !== wanted.tokenId || record.kind !== wanted.kind || record.subjectHash !== wanted.subjectHash) {
    return "mismatch";
  }
  const status = approvalStatus(record, now);
  if (status === "expired") return "expired";
  if (status === "declined") return "declined";
  if (status === "pending") return "pending";
  return "ok";
}

/** The page lives on the garden's own origin and carries nothing but the id. */
export function approvalLink(origin: string, id: string): string {
  return `${origin.replace(/\/+$/, "")}/approve/${id}`;
}

export function approvalKey(prefix: string, id: string): string {
  return `${prefix}:approval:${id}`;
}

/** Finds the pending record for a request again when the agent retries it. */
export function approvalIndexKey(prefix: string, wanted: ApprovalWanted): string {
  return `${prefix}:approval-for:${wanted.userId}:${wanted.tokenId}:${wanted.kind}:${wanted.subjectHash}`;
}

/** What `/approve/<id>` tells a person who cannot decide. One answer for every reason. */
export const UNAVAILABLE_COPY = "This approval isn't available to this account. It may have expired, already been decided, or belong to a different account.";

export const DECISION_REFUSAL_COPY: Record<DecisionRefusal, string> = {
  "not-yours": UNAVAILABLE_COPY,
  expired: "This request has expired. Ask the assistant to ask again.",
  "already-decided": "This request was already decided.",
};

/** What each kind acts on, and how the person gets it back. Shown on the approval page. */
export const APPROVAL_KIND_COPY: Record<ApprovalKind, { things: string; undo: string }> = {
  "delete-rows": { things: "rows", undo: "Deleted rows go to the trash, and Undo in the grid restores them." },
  "trash-items": { things: "items", undo: "The trash keeps them for 30 days, and you can restore them from there." },
  "scribe-action": { things: "items", undo: "Nothing happens unless you approve. An approval covers this one run." },
};

/** The sentence an agent reads while it waits, with the link the user must open. */
export function describePending(record: ApprovalRecord, url: string): string {
  const minutes = Math.round(APPROVAL_TTL_SECONDS / 60);
  return `Waiting for the user: ${record.summary}. Give them this link and ask them to approve it (they must be signed in to their garden; it works once and lapses in ${minutes} minutes): ${url} — then, when they say they have, call the same tool again with exactly the same ${APPROVAL_KIND_COPY[record.kind].things}.`;
}

/** Parse what Redis returned; anything malformed is "no record", never a crash. */
export function parseApproval(raw: string | null | undefined): ApprovalRecord | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ApprovalRecord>;
    if (
      !isApprovalId(v.id) || typeof v.userId !== "string" || typeof v.tokenId !== "string" ||
      !(APPROVAL_KINDS as readonly string[]).includes(v.kind as string) ||
      typeof v.subjectHash !== "string" || typeof v.summary !== "string" || !Array.isArray(v.lines) ||
      v.lines.some((l) => typeof l !== "string") || typeof v.reason !== "string" || typeof v.client !== "string" ||
      typeof v.createdAt !== "string" || typeof v.expiresAt !== "string" ||
      !(["pending", "approved", "declined"] as const).includes(v.state as ApprovalState)
    ) {
      return null;
    }
    return v as ApprovalRecord;
  } catch {
    return null;
  }
}
