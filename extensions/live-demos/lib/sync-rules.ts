/**
 * What Finder may sync into the garden, and as what (LIVE-DEMOS-PLAN §14.4).
 *
 * Layers, so editing `.dgignore` can never weaken the protection:
 *  1. The FLOOR — names that are never garden content anywhere (dependency
 *     folders, caches). It lives in code, is checked before `.dgignore`, and a
 *     `!node_modules` line can't un-ignore it. Dotfiles (.git, .env*, .next,
 *     .cache…) are already kept local by `isFinderHousekeeping`.
 *  2. `.dgignore` — a demo's own patterns (gitignore syntax, via the `ignore`
 *     library); only ever ADDS exclusions.
 *  3. Limits — file count, total size and a burst rate per demo, against junk
 *     nobody predicted.
 * A refused item answers "excluded", which the Finder extension shows as
 * "not synced": it stays on the Mac and everything else keeps syncing.
 *
 * Pure (plus the `ignore` library). Pinned by `pnpm demos:tools:check`.
 */

import ignore from "ignore";
import { MAX_DEMO_SITE_BYTES } from "./preflight";

/** Never garden content, in any folder. Dot-named ones are handled as Finder housekeeping. */
export const SYNC_FLOOR_NAMES: ReadonlySet<string> = new Set([
  "node_modules",
  "bower_components",
  "__pycache__",
  "jspm_packages",
]);

/** The one dotfile a demo syncs: its own ignore list. */
export const DGIGNORE_NAME = ".dgignore";

export function isSyncFloorName(name: string): boolean {
  return SYNC_FLOOR_NAMES.has(name);
}

/** Per-demo limits on what Finder may add. */
export const MAX_DEMO_SYNC_FILES = 2000;
export const MAX_DEMO_SYNC_BYTES = MAX_DEMO_SITE_BYTES;
/** New items in a demo per minute before Finder's adds are held back. */
export const MAX_DEMO_SYNC_BURST = 300;

export interface DgIgnore {
  /** Is this path (relative to the demo, "/"-separated) ignored? */
  ignores: (relativePath: string, isFolder: boolean) => boolean;
  /** Lines that tried to un-ignore a floor name; shown as "can't un-ignore". */
  overriddenFloor: string[];
}

/** Parse a `.dgignore`. Comments and blanks are fine; the floor is not negotiable. */
export function parseDgIgnore(text: string | null | undefined): DgIgnore {
  const lines = (text ?? "").split(/\r?\n/);
  const overriddenFloor = lines
    .map((line) => line.trim())
    .filter((line) => line.startsWith("!") && SYNC_FLOOR_NAMES.has(line.slice(1).replace(/^\/+|\/+$/g, "").split("/").pop() ?? ""));
  const matcher = ignore().add(lines.join("\n"));
  return {
    ignores: (relativePath, isFolder) => {
      const clean = relativePath.replace(/^\/+/, "");
      if (!clean) return false;
      return matcher.ignores(isFolder ? `${clean}/` : clean);
    },
    overriddenFloor,
  };
}

const TEXT_EXTENSIONS = new Set([
  "html", "htm", "css", "js", "mjs", "cjs", "jsx", "ts", "tsx", "json", "md", "svg", "xml", "txt", "yml", "yaml", "webmanifest", "map",
]);

/** Text files below this become code items; larger ones stay uploaded files. */
export const MAX_DEMO_TEXT_ITEM_BYTES = 1024 * 1024;

export interface DemoTextItem {
  text: string;
}

/**
 * Should a file Finder created inside a demo become an editable code/HTML
 * item (D17)? Only for known text extensions (and `.dgignore`), under 1 MB,
 * and valid UTF-8 — anything else stays a file item so nothing is corrupted.
 */
export function demoTextItemFor(name: string, bytes: Uint8Array): DemoTextItem | null {
  if (bytes.length > MAX_DEMO_TEXT_ITEM_BYTES) return null;
  const ext = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (name !== DGIGNORE_NAME && !(ext && TEXT_EXTENSIONS.has(ext))) return null;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text };
  } catch {
    return null;
  }
}
