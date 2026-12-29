/**
 * Light or dark on a PUBLISHED page.
 *
 * A published page follows the visitor's device. It never reads the app's own
 * setting (`notes:settings`): `/u/<site>` shares an address with the app, so
 * that setting belongs to whoever is signed in, not to the site. When the owner
 * turns on the site's light/dark button, a visitor's choice is kept under the
 * site's own key and applies to that site alone. With the button off, an old
 * choice is ignored, because the visitor would have no way to undo it.
 *
 * `data-site-theme` on <html> marks that a published page is in charge;
 * ThemeProvider leaves light/dark alone while it is there.
 */

export type SiteThemeChoice = "light" | "system" | "dark";

export const SITE_THEME_ATTRIBUTE = "data-site-theme";
/** The visitor chose on this page, or a published page handed <html> back to the app. */
export const SITE_THEME_CHANGE = "sitetheme:change";
export const SITE_THEME_RELEASE = "sitetheme:release";

const DARK_QUERY = "(prefers-color-scheme: dark)";

export function siteThemeKey(tenantId: string): string {
  return `site-theme:${tenantId}`;
}

/** `null` key: the site has no button, so there is no choice to read. */
export function readSiteTheme(key: string | null): SiteThemeChoice {
  if (!key) return "system";
  try {
    const stored = window.localStorage.getItem(key);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // Storage may be blocked; follow the device.
  }
  return "system";
}

export function applySiteTheme(key: string | null): void {
  const choice = readSiteTheme(key);
  const dark = choice === "dark" || (choice === "system" && window.matchMedia(DARK_QUERY).matches);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.setAttribute("data-theme", dark ? "dark" : "light");
  root.setAttribute("data-theme-pref", choice);
  root.setAttribute(SITE_THEME_ATTRIBUTE, "");
  // The app's chosen look belongs to whoever is signed in, not to this site.
  root.removeAttribute("data-palette");
}

export function chooseSiteTheme(key: string, choice: SiteThemeChoice): void {
  try {
    if (choice === "system") window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, choice);
  } catch {
    // Not remembered, but the page below still changes.
  }
  applySiteTheme(key);
  window.dispatchEvent(new Event(SITE_THEME_CHANGE));
}

/** Keep following the device and other tabs until the returned function runs. */
export function followSiteTheme(key: string | null): () => void {
  const apply = () => applySiteTheme(key);
  const device = window.matchMedia(DARK_QUERY);
  apply();
  device.addEventListener("change", apply);
  window.addEventListener("storage", apply);
  return () => {
    device.removeEventListener("change", apply);
    window.removeEventListener("storage", apply);
    document.documentElement.removeAttribute(SITE_THEME_ATTRIBUTE);
    window.dispatchEvent(new Event(SITE_THEME_RELEASE));
  };
}

/** The same decision before first paint. Must agree with `applySiteTheme`. */
export function siteThemeScript(key: string | null): string {
  return `(function(key){try{
var choice="system";
if(key){try{var s=window.localStorage.getItem(key);if(s==="light"||s==="dark")choice=s}catch(_){}}
var dark=choice==="dark"||(choice==="system"&&window.matchMedia(${JSON.stringify(DARK_QUERY)}).matches);
var root=document.documentElement;
if(dark)root.classList.add("dark");else root.classList.remove("dark");
root.setAttribute("data-theme",dark?"dark":"light");
root.setAttribute("data-theme-pref",choice);
root.setAttribute(${JSON.stringify(SITE_THEME_ATTRIBUTE)},"");
root.removeAttribute("data-palette");
}catch(_){}})(${JSON.stringify(key)});`;
}
