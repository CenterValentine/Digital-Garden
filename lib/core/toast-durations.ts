/**
 * How long a toast stays up, by what it asks of the user. One place, so a
 * kind of toast lasts the same everywhere and changing it is one edit.
 *
 * A toast with no `duration` keeps sonner's default (4 s); only toasts that
 * name a kind here use these values.
 */
export const TOAST_DURATION_MS = {
  /**
   * A done action the user may want to take back ("Moved … · Undo"). Long
   * enough to notice a wrong target and reach the button (#189).
   */
  undo: 5000,
  /** A result to read: a few lines of what just ran and what it cost (#224). */
  report: 8000,
} as const;
