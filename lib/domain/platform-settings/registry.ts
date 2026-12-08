/**
 * Instance-wide switches the owner sets in the admin panel.
 *
 * Every setting is declared here once, with its code default and its schema.
 * A missing PlatformSetting row means the default, so a new setting needs no
 * migration and no backfill. Values that fail the schema also read as the
 * default (a bad row can never switch a paid feature ON).
 *
 * Client-safe: no Prisma. The server reads/writes in ./service.ts.
 */

import { z } from "zod";

interface PlatformSettingSpec<T> {
  label: string;
  description: string;
  /** Admin panel section the setting appears in. */
  section: "live-demos";
  schema: z.ZodType<T>;
  defaultValue: T;
}

function spec<T>(s: PlatformSettingSpec<T>): PlatformSettingSpec<T> {
  return s;
}

export const PLATFORM_SETTINGS = {
  "liveDemos.sandboxRender": spec({
    label: "Render demo screenshots in Vercel Sandbox",
    description:
      "garden_demo_render opens the draft in a short-lived Vercel Sandbox browser when no render service (DEMO_RENDER_URL) answers. Paid per use, inside the monthly sandbox wall.",
    section: "live-demos",
    schema: z.boolean(),
    defaultValue: false,
  }),
  "liveDemos.sandboxWorkspace": spec({
    label: "Cloud workspaces for Live Demos (Vercel Sandbox)",
    description:
      "garden_demo_run runs a toolchain demo's commands (npm install, build, dev server) in a per-demo Vercel Sandbox when the AI has no desktop to work on — a phone chat. Paid per use, inside the same monthly sandbox wall; sessions pause after 5 idle minutes.",
    section: "live-demos",
    schema: z.boolean(),
    defaultValue: false,
  }),
} as const;

export type PlatformSettingKey = keyof typeof PLATFORM_SETTINGS;
export type PlatformSettingValue<K extends PlatformSettingKey> =
  (typeof PLATFORM_SETTINGS)[K]["defaultValue"];

export function isPlatformSettingKey(key: string): key is PlatformSettingKey {
  return Object.prototype.hasOwnProperty.call(PLATFORM_SETTINGS, key);
}

/** The stored value if it passes the schema, else the default. */
export function resolvePlatformSetting<K extends PlatformSettingKey>(
  key: K,
  stored: unknown,
): PlatformSettingValue<K> {
  const s = PLATFORM_SETTINGS[key];
  if (stored === undefined || stored === null) return s.defaultValue as PlatformSettingValue<K>;
  const parsed = (s.schema as z.ZodType<unknown>).safeParse(stored);
  return (parsed.success ? parsed.data : s.defaultValue) as PlatformSettingValue<K>;
}
