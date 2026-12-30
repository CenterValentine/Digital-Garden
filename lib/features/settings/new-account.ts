/**
 * What a brand-new account starts with.
 *
 * A person who has never chosen a look reads `DEFAULT_PALETTE_ID` (Classic), and
 * that has to stay true: flipping the default would repaint every existing
 * account that never touched the picker. So new accounts are STAMPED instead:
 * their `settings` column is created with the look already chosen, exactly as if
 * they had picked it in Settings → Appearance. Anyone can change it there.
 *
 * Every `prisma.user.create` in product code passes `newAccountSettings()` —
 * `pnpm new-account-look:check` fails the build if one does not.
 *
 * Seam for a later admin-chosen look (BACKLOG "Admin chooses the instance
 * design theme"): that setting would be read here, in one place, and nowhere else.
 */

import type { Prisma } from "@/lib/database/generated/prisma";

/** Thinketh with its default accent, Brass. Must be a registered palette id. */
export const NEW_ACCOUNT_PALETTE_ID = "thinketh";

/**
 * A partial settings blob: `getUserSettings` validates it and deep-merges it over
 * `DEFAULT_SETTINGS`, so every other setting keeps its default.
 */
export function newAccountSettings(): Prisma.InputJsonValue {
  return { ui: { palette: NEW_ACCOUNT_PALETTE_ID } };
}
