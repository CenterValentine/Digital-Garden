/**
 * How a garden link opens (MCP-APPS-PLAN §1.6): the two choices a person can make
 * about the `/open/<id>` link, and the pure rules that turn them into behaviour.
 *
 *   openIn     which app a link opens in. Read by the launcher page.
 *   placement  where in the workspace it lands. Read when the desktop app hands a
 *              link to the page in place (`native:open-content`).
 *
 * Stored under `settings.links` (lib/features/settings/validation.ts), which is a
 * JSON column, so a new key needs no migration. Pure: no store, no Prisma, so the
 * launcher, the desktop hook, the settings page and `pnpm open-link:check` share
 * ONE definition of the values and what each one does.
 *
 *   aiOpen     whether an AI may open a note in the garden WITHOUT a click
 *              (`garden_open`, P6): off · ask · always.
 *   arrangement how an AI lays out items that belong together when it hands you
 *              ONE link for them (`garden_open` with `alongside`): auto · tabs ·
 *              split. The planning rules live in workspace-layout-link.ts.
 *
 * Not here on purpose: "Bring the app to the front" waits for the desktop app's
 * own background check (P6b), the only place that could take focus. A link a
 * person clicks always brings the app forward.
 */

/** Which app a clicked garden link opens in. */
export const OPEN_IN_VALUES = ["desktop", "browser", "ask"] as const;
export type OpenInPreference = (typeof OPEN_IN_VALUES)[number];

/** Where in the workspace an item handed over from outside lands. */
export const PLACEMENT_VALUES = ["tab", "current", "opposite"] as const;
export type OpenPlacement = (typeof PLACEMENT_VALUES)[number];

/** Whether an AI you have connected may open a note for you without a click. */
export const AI_OPEN_VALUES = ["off", "ask", "always"] as const;
export type AiOpenPreference = (typeof AI_OPEN_VALUES)[number];

/**
 * How an AI arranges several items it opens together.
 *
 *   auto   the "fewer than 4" principle (default): 2 or 3 items each get their
 *          own pane, side by side; exactly 4 become tabs in one pane. Three
 *          panes you can read at once is the most a screen holds comfortably.
 *          5 or more are spread evenly over a quad as tabs (12 → 3 in each).
 *   tabs   always tabs in one pane, however many.
 *   split  a pane each for up to 4 items (a quad); past that, spread evenly
 *          over the quad as tabs.
 *
 * What the person says in the conversation ("put these side by side") always
 * wins over this: it is the default, not a lock.
 */
export const ARRANGEMENT_VALUES = ["auto", "tabs", "split"] as const;
export type ArrangementPreference = (typeof ARRANGEMENT_VALUES)[number];

export const DEFAULT_OPEN_IN: OpenInPreference = "desktop";
/** Asking first is the default: a note appearing on its own is the person's call. */
export const DEFAULT_AI_OPEN: AiOpenPreference = "ask";
export const DEFAULT_PLACEMENT: OpenPlacement = "tab";
export const DEFAULT_ARRANGEMENT: ArrangementPreference = "auto";

export function isOpenIn(value: unknown): value is OpenInPreference {
  return typeof value === "string" && (OPEN_IN_VALUES as readonly string[]).includes(value);
}

export function isAiOpen(value: unknown): value is AiOpenPreference {
  return typeof value === "string" && (AI_OPEN_VALUES as readonly string[]).includes(value);
}

/** The stored value, or the default for anything unknown (never trusts a stale setting). */
export function resolveAiOpen(value: unknown): AiOpenPreference {
  return isAiOpen(value) ? value : DEFAULT_AI_OPEN;
}

export function isArrangement(value: unknown): value is ArrangementPreference {
  return typeof value === "string" && (ARRANGEMENT_VALUES as readonly string[]).includes(value);
}

/** The stored value, or the default for anything unknown. */
export function resolveArrangement(value: unknown): ArrangementPreference {
  return isArrangement(value) ? value : DEFAULT_ARRANGEMENT;
}

export function isPlacement(value: unknown): value is OpenPlacement {
  return typeof value === "string" && (PLACEMENT_VALUES as readonly string[]).includes(value);
}

/**
 * What the launcher should do, given what it knows.
 *
 * `account` is the signed-in person's stored choice (null when signed out: the
 * launcher is public). `thisBrowser` is the "always open in this browser" flag a
 * signed-out visitor can still set. A stored account choice always wins: it is
 * the person's, where the browser flag is a guess about one browser.
 */
export function resolveOpenIn(
  account: unknown,
  thisBrowser: "browser" | null,
): OpenInPreference {
  if (isOpenIn(account)) return account;
  return thisBrowser === "browser" ? "browser" : DEFAULT_OPEN_IN;
}

/** The slice of `requestOpenContent`'s options a placement decides. */
export interface PlacementOptions {
  pin?: boolean;
  paneId?: string;
}

/**
 * Open options for an item handed over from outside the workspace.
 *
 *   tab       a new, kept tab in the pane you are working in (default)
 *   current   the pane's preview tab, like a single click in the file tree
 *   opposite  the other pane. With one pane there is no other, so it is a tab.
 *
 * `oppositePaneId` is resolved by the caller from the live layout; it is null or
 * equal to the active pane when there is nothing to open beside.
 */
export function placementOpenOptions(
  placement: unknown,
  activePaneId: string,
  oppositePaneId: string | null,
): PlacementOptions {
  const chosen = isPlacement(placement) ? placement : DEFAULT_PLACEMENT;
  // Exhaustive on purpose: a new placement value is a compile error here, and an
  // unknown stored value never reaches the switch (the guard above replaces it).
  switch (chosen) {
    case "current":
      return {};
    case "opposite":
      return oppositePaneId && oppositePaneId !== activePaneId
        ? { pin: true, paneId: oppositePaneId }
        : { pin: true };
    case "tab":
      return { pin: true };
  }
}
