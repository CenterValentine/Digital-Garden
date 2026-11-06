/**
 * Scribe — shared server types (SCRIBE-PLAN §2).
 *
 * Scribe is the top-level locate → land → delegate chat. These types travel
 * on the tool context (`ToolExecuteContext.scribe`) so tools can tell a
 * Scribe turn from a note chat without re-reading the conversation.
 */

export type ScribeLedgerStatus = "landed" | "declined" | "delegated";
export type ScribeTargetType = "data" | "note" | "folder";

/** One ledger row — intent → target, as stored in `settings.ai.scribe.ledger`. */
export interface ScribeLedgerEntry {
  /** The user's phrase, normalized by `normalizeIntent` (max 280 chars). */
  intent: string;
  targetId: string;
  targetTitle: string;
  targetType: ScribeTargetType;
  status: ScribeLedgerStatus;
  /** Epoch ms. */
  at: number;
  /** The Scribe session (Conversation id) that produced the entry. */
  sessionId?: string;
}

/** What the chat route hands every tool on a Scribe turn. */
export interface ScribeToolContext {
  /** The Scribe session (a `kind: scribe` Conversation). */
  sessionId: string;
  /**
   * The user's latest message, verbatim — the "intent" the ledger records
   * when a landing succeeds. Harness-known, so the model cannot misreport it.
   */
  intentText: string;
  /** The ledger as read at the start of the turn (newest first). */
  ledger: readonly ScribeLedgerEntry[];
  /** The node Scribe was launched from, when any (P9). */
  launchedFrom?: { contentId: string; title: string };
  /**
   * Record a ledger entry. Best-effort: a failed write logs and never fails
   * the tool (folder-assist precedent).
   */
  record: (entry: Omit<ScribeLedgerEntry, "at" | "sessionId">) => Promise<void>;
}
