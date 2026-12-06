/**
 * Which notification kinds can also arrive by email, and each one's default.
 * Client-safe (no Prisma) — the settings UI and the server share it.
 *
 * Kinds not listed here never email (comment.new, workflow.*, studio.run,
 * system.announcement …) — adding one is a product decision, recorded in
 * OUTBOUND-EMAIL-PLAN.md. Owner decision 2026-12-03: things addressed to
 * you are ON, the rest OFF.
 *
 * Stored at settings.notifications.emailKinds[kind] = boolean; an absent key
 * means "the default below".
 */

export const EMAIL_KIND_DEFAULTS = {
  "comment.mention": true,
  "comment.reply": true,
  "dm.message": true,
  "connection.invite": true,
  "connection.accepted": false,
  "ai.notify": false,
} as const satisfies Record<string, boolean>;

export type EmailableKind = keyof typeof EMAIL_KIND_DEFAULTS;

export const EMAIL_KIND_LABELS: Record<EmailableKind, { label: string; description: string }> = {
  "comment.mention": { label: "@mentions", description: "Someone mentions you in a comment." },
  "comment.reply": { label: "Comment replies", description: "A reply in a thread you're part of." },
  "dm.message": { label: "Direct messages", description: "One email per conversation until you read it." },
  "connection.invite": { label: "Connection invites", description: "Someone invites you to connect." },
  "connection.accepted": { label: "Accepted invites", description: "Someone accepts your invite." },
  "ai.notify": { label: "AI notices", description: "Assistant reminders, and notices when an MCP client changes your data." },
};

export function isEmailableKind(kind: string): kind is EmailableKind {
  return Object.prototype.hasOwnProperty.call(EMAIL_KIND_DEFAULTS, kind);
}

export function readEmailKinds(settings: unknown): Record<string, boolean> {
  if (typeof settings !== "object" || settings === null) return {};
  const section = (settings as Record<string, unknown>).notifications;
  if (typeof section !== "object" || section === null) return {};
  const raw = (section as Record<string, unknown>).emailKinds;
  if (typeof raw !== "object" || raw === null) return {};
  const out: Record<string, boolean> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "boolean") out[key] = value;
  }
  return out;
}

/** Is `kind` on by email, given the stored map? Unknown kinds: never. */
export function emailKindEnabled(stored: Record<string, boolean> | undefined, kind: string): boolean {
  if (!isEmailableKind(kind)) return false;
  return stored?.[kind] ?? EMAIL_KIND_DEFAULTS[kind];
}

export function wantsEmailFor(settings: unknown, kind: string): boolean {
  return emailKindEnabled(readEmailKinds(settings), kind);
}
