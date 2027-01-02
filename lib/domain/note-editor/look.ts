/**
 * The garden's look, as the chat note editor wears it: the surface roles of the palette
 * the person chose in Settings → Appearance, in both modes. Light or dark is the chat
 * app's call, so the editor never sits dark in a light conversation.
 *
 * Pure: the server sends it, the View applies it, the gate checks it.
 */
import { getPalette, type Palette } from "@/lib/design/palettes";

/** One color per role, named as `shell.html` reads it (`--g-<role>`). */
function roles({ surfaces, washes }: Palette, mode: "light" | "dark") {
  const { base, chrome, sunken, selected } = surfaces[mode];
  return {
    paper: base.bg, ink: base.ink, quiet: base.muted, heading: base.heading,
    accent: base.accent, brand: base.brand, line: base.hairline, edge: base.edge,
    bar: chrome.bg, "bar-ink": chrome.ink, "bar-quiet": chrome.muted, "bar-heading": chrome.heading, "bar-bad": chrome.danger, "bar-accent": chrome.accent,
    well: sunken.bg, "well-ink": sunken.ink,
    on: selected.bg, "on-ink": selected.ink, wash: washes[mode][0],
  };
}

export type LookRoles = ReturnType<typeof roles>;
export interface EditorLook { light: LookRoles; dark: LookRoles }

/** An unknown or missing palette is the garden's default, as everywhere else. */
export function editorLook(settings: unknown): EditorLook {
  const chosen = (settings as { ui?: { palette?: unknown } } | null | undefined)?.ui?.palette;
  const palette = getPalette(typeof chosen === "string" ? chosen : null);
  return { light: roles(palette, "light"), dark: roles(palette, "dark") };
}

const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%/]+\))$/i;

/** The CSS variables for a look. Anything that isn't a plain color is left out. */
export function lookVariables(look: unknown): Array<[string, string]> {
  const { light, dark } = (look ?? {}) as { light?: Record<string, unknown>; dark?: Record<string, unknown> };
  return Object.entries(light ?? {}).flatMap(([role, value]): Array<[string, string]> => {
    const night = dark?.[role];
    const plain = (v: unknown): v is string => typeof v === "string" && COLOR.test(v);
    return /^[a-z-]+$/.test(role) && plain(value) && plain(night) ? [[`--g-${role}`, `light-dark(${value}, ${night})`]] : [];
  });
}
