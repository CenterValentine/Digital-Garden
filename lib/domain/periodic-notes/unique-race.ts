/**
 * Find-or-create races.
 *
 * "Open today's note" reads the period index, finds nothing, picks a slug and
 * inserts. Two callers in the same instant (two tabs, the desktop menu-bar item
 * plus the app, the census's light and dark captures) both find nothing, both
 * pick the same slug, and the second insert trips the unique
 * (ownerId, slug) constraint, which used to surface as a 500 on the first
 * `/api/periodic-notes/resolve` of a day.
 *
 * The loser did nothing wrong, so the whole find-then-create runs again: this
 * time the winner's committed note is there to be found, and the answer is the
 * same note. Anything that is not a unique violation is a real failure and is
 * rethrown at once.
 */

/** Prisma's "unique constraint failed" code, on PrismaClientKnownRequestError. */
const UNIQUE_VIOLATION = "P2002";

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

/**
 * Run `attempt` (a COMPLETE find-then-create, including its own transaction),
 * running it again when it loses a unique-constraint race. Gives up after
 * `attempts` tries so a genuine duplicate, one that re-reading cannot resolve,
 * still fails loudly.
 */
export async function retryOnUniqueRace<T>(
  attempt: () => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let tried = 1; ; tried++) {
    try {
      return await attempt();
    } catch (error) {
      if (tried >= attempts || !isUniqueViolation(error)) throw error;
    }
  }
}
