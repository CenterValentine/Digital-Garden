/**
 * An AI's presence on a note (MCP-APPS-PLAN §10.1): while ChatGPT or Claude
 * works with an item through the garden's MCP server, the person who owns it
 * sees "ChatGPT is reading" or "Claude edited this 20 s ago" on that note's tab,
 * beside the human presence discs.
 *
 * Pure rules, no I/O, so the gate can run them: what a record holds, how long
 * it stays true, how it is worded, and which Redis key it lives under. The
 * Redis side is `ai-presence.ts`.
 *
 * Three decisions are built into the shapes here.
 *
 *  - OWNER ONLY. The key carries the owner's id and a read asks for the signed-in
 *    user's id, so one person's AI activity can never be listed to someone else,
 *    shared note or not. (Whether a collaborator should see "David's ChatGPT is
 *    editing" is an open question in the plan; the answer for now is no.)
 *  - AN AI IS NEVER A PERSON. The record has a client name and an action and no
 *    user fields; the page draws it as an AI chip, not a disc, and it is a
 *    separate field of the presence response, so nothing that counts the people
 *    on a note (tab sleep, collaboration) can count an AI.
 *  - IT EXPIRES ON ITS OWN. Two minutes, and the reader also checks the age, so a
 *    field left behind by an old call is never shown as current.
 */

import { normalizeContentId } from "@/lib/domain/content/open-link";

export const AI_PRESENCE_TTL_SECONDS = 120;
/** At most this many AI chips on one note. */
export const MAX_AI_PRESENCE_PER_NOTE = 3;
export const MAX_AI_CLIENT_CHARS = 40;
/** Within this many seconds the label says "is reading", after it "read this … ago". */
export const AI_PRESENCE_NOW_SECONDS = 30;

export const AI_PRESENCE_ACTIONS = ["reading", "editing"] as const;
export type AiPresenceAction = (typeof AI_PRESENCE_ACTIONS)[number];

export function isAiPresenceAction(value: unknown): value is AiPresenceAction {
  return typeof value === "string" && (AI_PRESENCE_ACTIONS as readonly string[]).includes(value);
}

export interface AiPresence {
  client: string;
  action: AiPresenceAction;
  /** ISO time of the call. */
  at: string;
}

/** What the page is sent: the age is computed here, so the browser's clock never matters. */
export interface AiPresenceView {
  client: string;
  action: AiPresenceAction;
  ageSeconds: number;
  label: string;
}

/** The token's name is user-chosen text: one line, no control characters, capped. */
export function tidyClient(raw: unknown): string {
  const flat = (typeof raw === "string" ? raw : "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!flat) return "An AI";
  return flat.length > MAX_AI_CLIENT_CHARS ? `${flat.slice(0, MAX_AI_CLIENT_CHARS - 1)}…` : flat;
}

/** Two tokens with the same name on one note are one chip. */
export function clientField(client: string): string {
  return tidyClient(client).toLowerCase();
}

/** One hash per (owner, note); null for anything that is not a pair of ids, so a key can never be injected. */
export function aiPresenceKey(prefix: string, userId: string, contentId: string): string | null {
  const user = normalizeContentId(userId);
  const content = normalizeContentId(contentId);
  if (!user || !content) return null;
  return `${prefix}:ai-presence:${user}:${content}`;
}

export function buildAiPresence(input: { client: unknown; action: AiPresenceAction }, now: Date): AiPresence {
  return { client: tidyClient(input.client), action: input.action, at: now.toISOString() };
}

export function parseAiPresence(raw: string | null | undefined): AiPresence | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (typeof v.client !== "string" || !isAiPresenceAction(v.action) || typeof v.at !== "string" || Number.isNaN(Date.parse(v.at))) return null;
  return { client: tidyClient(v.client), action: v.action, at: new Date(v.at).toISOString() };
}

export function ageSeconds(record: AiPresence, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(record.at)) / 1000));
}

/** "ChatGPT is reading" while it is happening; "Claude edited this 20 s ago" after. */
export function describeAiPresence(client: string, action: AiPresenceAction, age: number): string {
  if (age < AI_PRESENCE_NOW_SECONDS) return `${client} is ${action === "editing" ? "editing" : "reading"}`;
  const ago = age < 60 ? `${age} s ago` : `${Math.floor(age / 60)} min ago`;
  return `${client} ${action === "editing" ? "edited" : "read"} this ${ago}`;
}

/** The records still true now, newest first, capped, ready to send. */
export function freshAiPresence(records: AiPresence[], now: Date): AiPresenceView[] {
  return records
    .map((record) => ({ record, age: ageSeconds(record, now) }))
    .filter(({ record, age }) => age <= AI_PRESENCE_TTL_SECONDS && Date.parse(record.at) <= now.getTime() + 5_000)
    .sort((a, b) => a.age - b.age)
    .slice(0, MAX_AI_PRESENCE_PER_NOTE)
    .map(({ record, age }) => ({
      client: record.client,
      action: record.action,
      ageSeconds: age,
      label: describeAiPresence(record.client, record.action, age),
    }));
}
