"use client";

/**
 * The light/dark button on a published site. Only there when the site's owner
 * turned it on (Settings → Sites & Domains). Cycles light → system → dark and
 * remembers the choice for this site alone (lib/features/theme/site-theme.ts).
 */

import { useCallback, useSyncExternalStore } from "react";
import {
  chooseSiteTheme,
  readSiteTheme,
  SITE_THEME_CHANGE,
  type SiteThemeChoice,
} from "@/lib/features/theme/site-theme";

const ORDER: SiteThemeChoice[] = ["light", "system", "dark"];
const LABELS: Record<SiteThemeChoice, string> = { light: "Light", system: "System", dark: "Dark" };
const ICONS: Record<SiteThemeChoice, string> = { light: "☀", system: "◐", dark: "☾" };

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(SITE_THEME_CHANGE, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(SITE_THEME_CHANGE, onChange);
  };
}

export function PublicThemeToggle({ storageKey }: { storageKey: string }) {
  // Null on the server: the button appears once the visitor's choice is known.
  const choice = useSyncExternalStore<SiteThemeChoice | null>(
    subscribe,
    () => readSiteTheme(storageKey),
    () => null,
  );
  const cycle = useCallback(() => {
    const at = ORDER.indexOf(readSiteTheme(storageKey));
    chooseSiteTheme(storageKey, ORDER[(at + 1) % ORDER.length] ?? "system");
  }, [storageKey]);

  if (!choice) return null;
  return (
    <button
      type="button"
      onClick={cycle}
      className="public-theme-toggle"
      aria-label={`Theme: ${LABELS[choice]}. Click to change.`}
      title={`Theme: ${LABELS[choice]} (click to change)`}
      data-theme-toggle-state={choice}
    >
      <span aria-hidden="true">{ICONS[choice]}</span>
      <span className="public-theme-toggle-label">{LABELS[choice]}</span>
    </button>
  );
}
