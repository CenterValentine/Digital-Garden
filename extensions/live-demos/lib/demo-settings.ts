/**
 * A Live Demo's own settings (`DemoPayload.settings`, JSON — no migration):
 * toolchain mode (L2c) and the cloud workspace's bookkeeping (L2d).
 *
 * Toolchain mode means the demo's files are SOURCE (a package.json with a
 * build script); what the address serves is a BUILD, published from the
 * desktop by the helper or from the cloud workspace — never the source tree
 * itself (plan §14.2).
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

export interface DemoSettings {
  toolchain: boolean;
  buildCommand: string;
  outputDir: string;
  devCommand: string;
  workspace: DemoWorkspaceState;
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
  };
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
