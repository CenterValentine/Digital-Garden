/**
 * Scribe ledger (SCRIBE-PLAN P2) — the cross-session memory of
 * intent → target, generalizing `settings.ai.folderAssistant.recent`.
 *
 * Stored under `settings.ai.scribe.ledger`, newest first, capped. A later
 * `declined` for the same (intent, target) overrides an earlier `landed`:
 * the user's most recent verdict wins, exactly as folder-assist treats a
 * rejection after a success.
 *
 * Pure helpers (`normalizeIntent`, `findLedgerHit`, `renderLedgerForPrompt`)
 * have no I/O so the directness rule can be unit-pinned by a script.
 */

import { getUserSettings, updateUserSettings } from "@/lib/features/settings";
import { logger } from "@/lib/core/logger";
import type { ScribeLedgerEntry } from "./types";

export const SCRIBE_LEDGER_CAP = 48;

const STOP_WORDS = new Set([
  "a", "an", "the", "to", "my", "our", "in", "into", "on", "for", "of", "and",
  "please", "can", "you", "could", "would", "add", "put", "save", "this", "that",
  "it", "me", "us", "with", "at", "is", "are", "be",
]);

/** Lowercase, strip punctuation, collapse whitespace, cap length. */
export function normalizeIntent(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 280);
}

/** Content tokens of a normalized intent (stop words removed). */
export function intentTokens(normalized: string): Set<string> {
  const out = new Set<string>();
  for (const t of normalized.split(" ")) {
    if (t.length >= 2 && !STOP_WORDS.has(t)) out.add(t);
  }
  return out;
}

/**
 * Does the ledger already know where this intent lands? A hit is the newest
 * entry whose intent matches exactly, or shares at least two content tokens
 * covering ≥ 60% of the shorter token set. Returns the entry regardless of
 * status — callers decide what `declined` means (the directness rule treats
 * it as "not a hit"; the prompt renders it as DECLINED).
 */
export function findLedgerHit(
  ledger: readonly ScribeLedgerEntry[],
  intentText: string,
): ScribeLedgerEntry | null {
  const intent = normalizeIntent(intentText);
  if (!intent) return null;
  const tokens = intentTokens(intent);
  for (const entry of ledger) {
    if (entry.intent === intent) return entry;
    if (tokens.size === 0) continue;
    const theirs = intentTokens(entry.intent);
    if (theirs.size === 0) continue;
    let shared = 0;
    for (const t of tokens) if (theirs.has(t)) shared += 1;
    const shorter = Math.min(tokens.size, theirs.size);
    if (shared >= 2 && shared / shorter >= 0.6) return entry;
  }
  return null;
}

/** The newest entry for a target, if any. */
export function latestForTarget(
  ledger: readonly ScribeLedgerEntry[],
  targetId: string,
): ScribeLedgerEntry | null {
  return ledger.find((e) => e.targetId === targetId) ?? null;
}

/**
 * Prompt rendering (P2, P12): every line names the target in the `@[Title](id)`
 * form chat renders as an openable pill, so a ledger hit is already a link.
 */
export function renderLedgerForPrompt(ledger: readonly ScribeLedgerEntry[]): string {
  if (ledger.length === 0) {
    return "Ledger: empty — nothing has landed through Scribe yet, so every landing this session is a first landing (propose, do not write directly).";
  }
  const landed = new Map<string, { entry: ScribeLedgerEntry; count: number }>();
  const declined: ScribeLedgerEntry[] = [];
  const delegated: ScribeLedgerEntry[] = [];
  for (const e of ledger) {
    if (e.status === "declined") {
      declined.push(e);
      continue;
    }
    if (e.status === "delegated") {
      delegated.push(e);
      continue;
    }
    const key = `${e.intent}→${e.targetId}`;
    const cur = landed.get(key);
    if (cur) cur.count += 1;
    else landed.set(key, { entry: e, count: 1 });
  }
  const lines: string[] = ["Ledger (newest first; targets are links — copy them verbatim):"];
  let n = 0;
  for (const { entry, count } of landed.values()) {
    if (n++ >= 8) break;
    lines.push(
      `• "${entry.intent}" → @[${entry.targetTitle}](${entry.targetId}) [${entry.targetType}] (landed ${count}×, last ${new Date(entry.at).toISOString().slice(0, 10)})`,
    );
  }
  for (const e of declined.slice(0, 5)) {
    lines.push(`• DECLINED: "${e.intent}" → @[${e.targetTitle}](${e.targetId}) — do not propose this target for that again.`);
  }
  for (const e of delegated.slice(0, 3)) {
    lines.push(`• delegated: "${e.intent}" → a chat in @[${e.targetTitle}](${e.targetId})`);
  }
  return lines.join("\n");
}

/** Read the ledger (newest first). Never throws. */
export async function readScribeLedger(userId: string): Promise<ScribeLedgerEntry[]> {
  try {
    const settings = await getUserSettings(userId);
    const ai = settings.ai as { scribe?: { ledger?: ScribeLedgerEntry[] } };
    return ai.scribe?.ledger ?? [];
  } catch (error) {
    logger.warn({ layer: "ai", event: "scribe.ledger.read_failed", error: String(error) });
    return [];
  }
}

/** Prepend an entry, cap the list. Best-effort: logs on failure, never throws. */
export async function recordScribeLedger(
  userId: string,
  entry: ScribeLedgerEntry,
): Promise<void> {
  try {
    const existing = await readScribeLedger(userId);
    const next = [entry, ...existing].slice(0, SCRIBE_LEDGER_CAP);
    await updateUserSettings(userId, { ai: { scribe: { ledger: next } } } as never);
  } catch (error) {
    logger.warn({ layer: "ai", event: "scribe.ledger.write_failed", error: String(error) });
  }
}
