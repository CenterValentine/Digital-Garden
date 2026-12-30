"use client";

import { useEffect, useState } from "react";
import { DEFAULT_PALETTE_ID } from "@/lib/design/palettes";
import { SITE_THEME_ATTRIBUTE, SITE_THEME_RELEASE } from "./site-theme";
import { usePalettePreference, useResolvedTheme, useThemePreference } from "./useResolvedTheme";

/**
 * ThemeProvider — applies the resolved theme to <html> on every change.
 *
 * The pre-hydration script in `THEME_SCRIPT` handles the initial paint;
 * this provider keeps the class in sync afterwards as:
 *   - the user changes their preference,
 *   - the backend `SettingsInitializer` fetches a different preference,
 *   - the OS color-scheme flips (only relevant when preference === "system").
 *
 * A published page decides light/dark for itself (site-theme.ts). While one is
 * showing this stays out of the way, and takes over again when it is left.
 *
 * It also applies `data-palette` (the look), independent of light/dark.
 *
 * Does not render its own element — children pass through untouched.
 */
export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const resolved = useResolvedTheme();
  const preference = useThemePreference();
  const palette = usePalettePreference();

  const [released, setReleased] = useState(0);
  useEffect(() => {
    const onRelease = () => setReleased((count) => count + 1);
    window.addEventListener(SITE_THEME_RELEASE, onRelease);
    return () => window.removeEventListener(SITE_THEME_RELEASE, onRelease);
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (root.hasAttribute(SITE_THEME_ATTRIBUTE)) return;
    if (resolved === "dark") root.classList.add("dark");
    else root.classList.remove("dark");
    root.setAttribute("data-theme", resolved);
    root.setAttribute("data-theme-pref", preference);
  }, [resolved, preference, released]);

  // The palette is its own axis beside light/dark. The default is "no
  // attribute", matching what the pre-hydration script leaves behind.
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    // A published page keeps the app's look off; it comes back on the way out.
    if (root.hasAttribute(SITE_THEME_ATTRIBUTE)) return;
    if (palette === DEFAULT_PALETTE_ID) root.removeAttribute("data-palette");
    else root.setAttribute("data-palette", palette);
  }, [palette, released]);

  return <>{children}</>;
}
