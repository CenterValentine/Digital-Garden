/**
 * A Live Demo's own settings (`DemoPayload.settings`, JSON — no migration):
 * toolchain mode (L2c) and the cloud workspace's bookkeeping (L2d).
 *
 * Toolchain mode means the demo's files are SOURCE (a package.json with a
 * build script); what the address serves is a BUILD, published from the
 * desktop by the helper or from the cloud workspace — never the source tree
 * itself (plan §14.2).
 *
 * L3 adds the gateway's switches: actions are DECLARED in the demo's
 * `garden.actions.json` and on unless listed in `actionsDisabled` (D2: on/off
 * presets, no approvals), whether drafts may load third-party scripts, and
 * where each demo database's saved seed lives (for "Reset to seed").
 *
 * Pure — no Prisma, no React. Pinned by `pnpm demos:tools:check`.
 */

export interface DemoWorkspaceState {
  /** The running Vercel Sandbox session, if any. */
  sessionId?: string;
  /** Who started it (one running session per user, §14.6 layer 2). */
  userId?: string;
  startedAt?: string;
  lastActivityAt?: string;
  /** The gate port's public route (only answers requests carrying `gateSecret`). */
  routeUrl?: string;
  gateSecret?: string;
  /** The dev server was started in this session (the draft proxies to it). */
  serving?: boolean;
  /** path → sha256 of what was last written into the workspace. */
  pushed?: Record<string, string>;
  /** Set once the per-demo sandbox exists (first start done). */
  created?: boolean;
}

/** A demo database's saved starting rows (stored as a JSON file in the owner's storage). */
export interface DemoSeedRef {
  savedAt: string;
  rows: number;
  key: string;
}

export interface DemoSettings {
  toolchain: boolean;
  buildCommand: string;
  outputDir: string;
  devCommand: string;
  workspace: DemoWorkspaceState;
  /** Action aliases switched off in the Live Demo tab. Everything declared is on otherwise. */
  actionsDisabled: string[];
  /**
   * Drafts block third-party scripts by default: a draft's hostname is its
   * credential, and tracking snippets (HubSpot, Intercom…) record page URLs.
   */
  thirdPartyInDrafts: boolean;
  /** Database id → its saved seed. */
  seeds: Record<string, DemoSeedRef>;
  /**
   * `.env` items OUTSIDE the demo the owner linked in the Live Demo tab (V11:
   * one `Vendors/.env` of test-account keys, reused). Only the owner's tab
   * writes this — never the actions file, never an AI — so a demo can't
   * reach a secret nobody pointed it at.
   */
  linkedEnvIds: string[];
}

export const TOOLCHAIN_DEFAULTS = {
  buildCommand: "npm run build",
  outputDir: "dist",
  devCommand: "npm run dev",
} as const;

/**
 * Kept on the Mac in a toolchain demo even without a `.dgignore` line: build
 * output is never garden content (§14.2, §14.4). `.dgignore` may add more.
 */
export const TOOLCHAIN_IGNORE_LINES = ["dist/", "build/", "out/"] as const;

function text(value: unknown, fallback: string, max = 200): string {
  return typeof value === "string" && value.trim() && value.length <= max ? value.trim() : fallback;
}

/** Read the stored JSON; anything malformed reads as the default. */
export function readDemoSettings(raw: unknown): DemoSettings {
  const s = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const w = s.workspace && typeof s.workspace === "object" && !Array.isArray(s.workspace) ? (s.workspace as DemoWorkspaceState) : {};
  return {
    toolchain: s.toolchain === true,
    buildCommand: text(s.buildCommand, TOOLCHAIN_DEFAULTS.buildCommand),
    // An output dir is one relative folder: no "..", no absolute path.
    outputDir: /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(String(s.outputDir ?? "")) && !String(s.outputDir).split("/").includes("..")
      ? String(s.outputDir)
      : TOOLCHAIN_DEFAULTS.outputDir,
    devCommand: text(s.devCommand, TOOLCHAIN_DEFAULTS.devCommand),
    workspace: { ...w },
    actionsDisabled: Array.isArray(s.actionsDisabled)
      ? [...new Set((s.actionsDisabled as unknown[]).filter((a): a is string => typeof a === "string" && /^[a-z0-9][a-z0-9-]{0,39}$/.test(a)))].slice(0, 30)
      : [],
    thirdPartyInDrafts: s.thirdPartyInDrafts === true,
    seeds: readSeeds(s.seeds),
    linkedEnvIds: Array.isArray(s.linkedEnvIds)
      ? [...new Set((s.linkedEnvIds as unknown[]).filter((id): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 5)
      : [],
  };
}

function readSeeds(raw: unknown): Record<string, DemoSeedRef> {
  const out: Record<string, DemoSeedRef> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = value as Partial<DemoSeedRef> | null;
    if (!/^[0-9a-f-]{36}$/i.test(id) || !v || typeof v.key !== "string" || typeof v.savedAt !== "string") continue;
    out[id] = { key: v.key, savedAt: v.savedAt, rows: typeof v.rows === "number" ? v.rows : 0 };
  }
  return out;
}

/**
 * Does this package.json ask for a build? The Live Demo tab offers toolchain
 * mode when it does (plan L2c: "suggested when a package.json with build
 * appears"). Unparseable JSON suggests nothing.
 */
export function packageJsonWantsBuild(packageJson: string | null | undefined): boolean {
  if (!packageJson) return false;
  try {
    const parsed = JSON.parse(packageJson) as { scripts?: Record<string, unknown> };
    return typeof parsed?.scripts?.build === "string" && parsed.scripts.build.trim().length > 0;
  } catch {
    return false;
  }
}

/** Where a toolchain demo's last change came from, for "last changed from …". */
export type DemoChangeSource = "finder" | "ai" | "garden" | "workspace";

export const DEMO_CHANGE_SOURCE_LABEL: Record<DemoChangeSource, string> = {
  finder: "Finder on your Mac",
  ai: "an AI (MCP)",
  garden: "the garden",
  workspace: "the cloud workspace",
};

export function isDemoChangeSource(value: unknown): value is DemoChangeSource {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(DEMO_CHANGE_SOURCE_LABEL, value);
}
