/** The section last published to in this browser, offered first next time. */
const KEY = "publishing:lastSection";

export function readLastSection(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberSection(pathId: string): void {
  try {
    localStorage.setItem(KEY, pathId);
  } catch {
    // Storage is off: the dialog just asks again.
  }
}

/** Called by forgetAccountBrowserState on sign-out. */
export function forgetLastSection(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing stored.
  }
}
