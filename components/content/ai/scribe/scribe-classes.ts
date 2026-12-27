/**
 * The palette-driven class pieces Scribe's surfaces share.
 *
 * Every Scribe color comes from the palette roles (text-ink*, surface-*,
 * token fills): no `dark:` pairs, no fixed grays. Three roles Scribe needs
 * (hover wash, brand ink, danger ink) arrive with the IDE-chrome theme work
 * (PR #394), so these read that variable and fall back to a role main has
 * today. Once #394 is on main, swap them for `hover:bg-wash-1`,
 * `text-ink-brand` and `text-ink-danger`, and list these files in
 * MIGRATED_REGIONS (lib/design/palettes/regions.ts).
 */

/** Hover veil for a row or a quiet button. */
export const HOVER_WASH = "hover:bg-[var(--wash-1,var(--surface-selected-bg))]";

/** The gold mark. Icons only: today's gold is not readable as text. */
export const BRAND_ICON = "text-[var(--ink-brand,var(--gold-primary))]";

/** Error text. */
export const DANGER_TEXT = "text-[var(--ink-danger,var(--ink))]";

export const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Icon-only button: 32px target. */
export const ICON_BUTTON = `inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors ${HOVER_WASH} ${FOCUS_RING}`;

/** The one filled action on a surface. */
export const PRIMARY_BUTTON = `inline-flex items-center justify-center gap-1.5 rounded-md bg-primary-fill px-3 py-1.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;

/** A bordered, quiet action. */
export const QUIET_BUTTON = `inline-flex items-center justify-center gap-1.5 rounded-md border border-edge px-2 py-1 text-xs font-medium text-ink transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${HOVER_WASH} ${FOCUS_RING}`;
