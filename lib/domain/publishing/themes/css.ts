/** A theme's values as CSS. Pure, so the server and the checks share it. */
import type { PublishedTheme, ThemeColors } from "./types";

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export function colorVariables(colors: ThemeColors): Record<string, string> {
  return Object.fromEntries(Object.entries(colors).map(([key, value]) => [`--pub-${kebab(key)}`, value]));
}

const block = (selector: string, vars: Record<string, string>) =>
  `${selector}{${Object.entries(vars).map(([name, value]) => `${name}:${value}`).join(";")}}`;

/**
 * The overrides for one site's page. "Today" needs none: its values are the
 * variables' defaults, so choosing it changes nothing at all.
 */
export function themeCss(theme: PublishedTheme): string {
  if (theme.id === "today") return "";
  const light: Record<string, string> = {
    ...colorVariables(theme.light),
    // Bold follows the text around it in light mode, and is set in dark, where
    // the default would otherwise be white.
    "--pub-strong": theme.light.heading,
  };
  const dark: Record<string, string> = { ...colorVariables(theme.dark), "--pub-strong": theme.dark.heading };
  if (theme.fonts?.body) light["--pub-font-body"] = theme.fonts.body;
  if (theme.fonts?.heading) light["--pub-font-heading"] = theme.fonts.heading;
  return block(".public-route", light) + block(".dark .public-route", dark);
}
