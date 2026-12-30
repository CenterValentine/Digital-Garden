/**
 * The palette-role class pieces Scribe's surfaces share. Every file under
 * components/content/ai/scribe is in MIGRATED_REGIONS
 * (lib/design/palettes/regions.ts), so `pnpm regions:check` rejects `dark:`
 * pairs and fixed colors here.
 */

/** Hover veil for a row or a quiet button. */
export const HOVER_WASH = "hover:bg-wash-1";

/** The brand mark on Scribe's icon. */
export const BRAND_ICON = "text-ink-brand";

/** Error text. */
export const DANGER_TEXT = "text-ink-danger";

export const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Icon-only button: 32px target. */
export const ICON_BUTTON = `inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-muted transition-colors ${HOVER_WASH} ${FOCUS_RING}`;

/** The one filled action on a surface. */
export const PRIMARY_BUTTON = `inline-flex items-center justify-center gap-1.5 rounded-md bg-primary-fill px-3 py-1.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;

/** A bordered, quiet action. */
export const QUIET_BUTTON = `inline-flex items-center justify-center gap-1.5 rounded-md border border-edge px-2 py-1 text-xs font-medium text-ink transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${HOVER_WASH} ${FOCUS_RING}`;
