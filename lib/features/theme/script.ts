/**
 * Pre-hydration theme script.
 *
 * Injected as an inline <script> in the root <head>. Runs synchronously during
 * HTML parsing, BEFORE React hydrates, so .dark is applied to <html> before
 * the browser paints — preventing the white-flash FOUC on dark-mode reloads.
 *
 * Source of truth: zustand-persist cache at localStorage["notes:settings"]
 * (shape: { state: { ui: { theme: "light" | "dark" | "system" } }, version }).
 * If absent or malformed, falls back to OS pref via matchMedia. Defaults to
 * "light" if everything fails.
 *
 * The same cache carries `ui.palette`, written to <html data-palette>. The
 * default palette is applied by REMOVING the attribute, so a page that never
 * chose one renders from the bare `:root` / `.dark` rules, as it always did.
 * Ids are checked against the registered list, so a stale or tampered value
 * cannot select a palette that does not exist.
 *
 * The runtime ThemeProvider re-applies the class on hydration, so any drift
 * between cached and backend-stored preference is reconciled on first paint
 * after settings sync.
 */
import { DEFAULT_PALETTE_ID, PALETTE_IDS } from "@/lib/design/palettes";

export const THEME_SCRIPT = `
(function () {
  try {
    var theme = "system";
    try {
      var raw = window.localStorage.getItem("notes:settings");
      if (raw) {
        var parsed = JSON.parse(raw);
        var stored = parsed && parsed.state && parsed.state.ui && parsed.state.ui.theme;
        if (stored === "light" || stored === "dark" || stored === "system") {
          theme = stored;
        }
      }
    } catch (_) {}

    var palette = ${JSON.stringify(DEFAULT_PALETTE_ID)};
    var known = ${JSON.stringify(PALETTE_IDS)};
    try {
      var rawPalette = window.localStorage.getItem("notes:settings");
      if (rawPalette) {
        var p = JSON.parse(rawPalette);
        var chosen = p && p.state && p.state.ui && p.state.ui.palette;
        if (typeof chosen === "string" && known.indexOf(chosen) !== -1) palette = chosen;
      }
    } catch (_) {}

    var resolved = theme;
    if (theme === "system") {
      try {
        resolved = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      } catch (_) {
        resolved = "light";
      }
    }

    var root = document.documentElement;
    if (resolved === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    root.setAttribute("data-theme", resolved);
    root.setAttribute("data-theme-pref", theme);
    if (palette === ${JSON.stringify(DEFAULT_PALETTE_ID)}) root.removeAttribute("data-palette");
    else root.setAttribute("data-palette", palette);
  } catch (_) {
    // Fail open — render in light mode.
  }
})();
`;
