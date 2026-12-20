/**
 * The rules behind the in-app chat's workspace tools — pure (no Prisma, no `ai`),
 * so `pnpm chat:workspaces:check` pins them and the tools only apply them.
 *
 * The chat can now see which workspaces exist (`list_workspaces`), open content
 * in one (`open_content`), and keep a workspace's description current
 * (`update_workspace_description`). Owner brief (2026-12-19): the AI is TAME with
 * this. It offers before it acts, follows what the user chose in Settings → Links
 * & Desktop, and never makes a change the user cannot see. Prompt wording can be
 * ignored, so the tameness lives here, in code the model cannot talk past:
 *
 *   1. The user's setting decides whether the open tool EXISTS (`openToolAvailable`).
 *   2. The setting also decides what a call DOES (`decideChatOpen`): offer a button,
 *      or open — and there is no argument that overrides it.
 *   3. One open action per turn (`MAX_OPENS_PER_TURN`), so a loop cannot open a pile.
 *   4. Every change is reported with the old and the new text (`describeDescriptionEdit`).
 *   5. A hidden workspace is never named: it resolves like a missing one.
 */

import type { AiOpenPreference } from "@/lib/domain/content/open-link-preferences";
import type { AiWorkspace } from "@/extensions/workplaces/server/ai-visibility-pure";

/** One open action (one item, or one arranged link) per user message. */
export const MAX_OPENS_PER_TURN = 1;

/** A description the AI writes is held to this length: a label, not an essay. */
export const MAX_AI_DESCRIPTION_CHARS = 400;

/**
 * Whether `open_content` is offered to the model at all. "Off" in Settings means
 * "an AI gives me a link instead" — the tool is not in the toolbox, so there is
 * nothing to talk it into.
 */
export function openToolAvailable(mode: AiOpenPreference): boolean {
  return mode !== "off";
}

export type ChatOpenDecision =
  /** The user's setting is off: hand over a link (never reached while the tool is withheld). */
  | "link-off"
  /** This turn already opened something: say so, offer the rest in words. */
  | "budget"
  /** Leave a button in the garden; nothing opens until the user clicks it. */
  | "offer"
  /** The user allowed it: open straight away. */
  | "open";

/**
 * What one `open_content` call does. `opensThisTurn` counts calls already made
 * this turn, whatever they decided: a refused attempt still spends the budget, so
 * retrying cannot become a loop.
 */
export function decideChatOpen(mode: AiOpenPreference, opensThisTurn: number): ChatOpenDecision {
  if (mode === "off") return "link-off";
  if (opensThisTurn >= MAX_OPENS_PER_TURN) return "budget";
  return mode === "always" ? "open" : "offer";
}

/** What the model is told, honestly, about what its call did. It never claims the page opened. */
export function describeChatOpen(decision: ChatOpenDecision, title: string, where: string): string {
  switch (decision) {
    case "offer":
      return `I put an "Open" button for "${title}" in the user's garden (${where}). Nothing has opened: the user decides by clicking it. Tell them it is there.`;
    case "open":
      return `I asked the garden to open "${title}" in ${where}. It opens in the window the user has open; I can't see it happen, so say it was sent, not that it is showing.`;
    case "budget":
      return `I already did one open this turn. Don't open more: tell the user what else you would open and where, and let them ask.`;
    case "link-off":
      return `The user has asked AI not to open things for them. Give them the link instead.`;
  }
}

/** The prompt names the active workspace only when there is a choice to make (two or more). */
export const MIN_WORKSPACES_FOR_HINT = 2;

/**
 * The line (or two) in the volatile tail of the prompt. Null with fewer than two
 * visible workspaces: someone with only Main has no organizing decision to make,
 * and the line would cost tokens on every turn for nothing. A hidden active
 * workspace is not named (it is absent from `visible`), so it reads as "Main".
 */
export function workspacePromptHint(visible: readonly AiWorkspace[], activeId: string | null | undefined): string | null {
  if (visible.length < MIN_WORKSPACES_FOR_HINT) return null;
  const active = visible.find((w) => w.id === activeId) ?? visible.find((w) => w.main) ?? null;
  const where = active ? `the workspace "${active.name}"` : "their Main workspace";
  return (
    `The user keeps their work in ${visible.length} workspaces and is in ${where}. ` +
    `Keep related content together there. When it would help to show them something, OFFER first ("I can open these in <workspace> if you like") ` +
    `and only open it when they say yes or have asked. \`list_workspaces\` shows which workspaces exist and what each is for.`
  );
}

export type DescriptionEdit =
  | { kind: "unchanged" }
  /** The saved text is longer than an AI is shown: an edit would silently cut it. */
  | { kind: "too-long-to-edit"; savedChars: number }
  | { kind: "too-long"; max: number }
  | { kind: "edit"; previous: string | null; next: string };

/**
 * Whether the AI may replace a workspace's description with `proposed`, judged
 * against the FULL saved text (not the capped one the listing shows).
 *
 * The listing cuts a description at `AI_DESCRIPTION_MAX_CHARS`; an edit built on
 * the cut text would write back less than the user wrote. So when the saved text
 * is longer than the AI could see, the AI is told to leave it to the user.
 */
export function planDescriptionEdit(saved: string | null, proposed: string, visibleCap: number): DescriptionEdit {
  const next = proposed.replace(/\s+/g, " ").trim();
  const previous = saved?.trim() ? saved.trim() : null;
  if (previous && previous.replace(/\s+/g, " ").length > visibleCap) {
    return { kind: "too-long-to-edit", savedChars: previous.length };
  }
  if (next.length > MAX_AI_DESCRIPTION_CHARS) return { kind: "too-long", max: MAX_AI_DESCRIPTION_CHARS };
  if ((previous ?? "") === next) return { kind: "unchanged" };
  return { kind: "edit", previous, next };
}

/** The sentence the model must pass on, and the receipt the chat shows: old and new, side by side. */
export function describeDescriptionEdit(name: string, previous: string | null, next: string): string {
  return (
    `Updated the description of "${name}".\n` +
    `Before: ${previous ? `"${previous}"` : "(none)"}\n` +
    `After: "${next}"\n` +
    `Tell the user exactly this change. The previous text is kept, and they can restore it in Workspace settings.`
  );
}
