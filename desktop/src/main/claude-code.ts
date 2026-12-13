/**
 * "Connect Claude Code…" (LIVE-DEMOS-PLAN §14.7, L2c): set this Mac up so
 * Claude Code works on Live Demos locally.
 *
 *  1. The `garden` command on PATH (resources/bin/garden): `garden status`,
 *     `garden locate <id>`, `garden publish-demo <id> ./dist`. A COPY, not a
 *     symlink into the app: it finds the app by bundle id, so moving or
 *     renaming the app (the Thinketh rename) doesn't break it.
 *  2. The Digital Garden Claude Code plugin (resources/claude-plugin): the
 *     live-demos skill (generated from extensions/live-demos/lib/ai-guidance.ts)
 *     and the garden's MCP server at this app's origin. Installed as a local
 *     marketplace through Claude Code's own `claude plugin` commands; running
 *     it again updates both.
 *
 * Nothing here needs the Finder helper, but publishing a build does
 * (`garden publish-demo` runs garden-fp), so the dialog says when it's missing.
 */

import { app, dialog } from "electron";
import { execFile } from "node:child_process";
import { constants, accessSync, chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getAppOrigin } from "../shared/config";
import { finderHelperAvailable } from "./finder";

const MARKETPLACE = "digital-garden";
const PLUGIN = "digital-garden";

function resourcesDir(): string {
  return app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "resources");
}

function run(file: string, args: string[], timeoutMs = 60_000): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, env: { ...process.env, PATH: loginPath ?? process.env.PATH } }, (error, stdout, stderr) => {
      resolve({ ok: !error, out: `${stdout}${stderr}`.trim() });
    });
  });
}

/** A GUI app's PATH is minimal; the user's login shell knows where `claude` and ~/.local/bin are. */
let loginPath: string | undefined;
async function readLoginPath(): Promise<string> {
  if (loginPath) return loginPath;
  const shell = process.env.SHELL || "/bin/zsh";
  const result = await new Promise<string>((resolve) => {
    execFile(shell, ["-lic", 'printf "%s" "$PATH"'], { timeout: 10_000 }, (_error, stdout) => resolve(String(stdout ?? "")));
  });
  loginPath = result.split("\n").pop()?.trim() || process.env.PATH || "/usr/bin:/bin";
  return loginPath;
}

function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Install `garden` into the first writable PATH-like bin; ~/.local/bin as the fallback. */
async function installCli(): Promise<{ path: string; onPath: boolean }> {
  const source = join(resourcesDir(), "bin", "garden");
  if (!existsSync(source)) throw new Error(`the garden command isn't in this build (${source})`);
  const path = await readLoginPath();
  const dirs = path.split(":");
  const preferred = ["/opt/homebrew/bin", "/usr/local/bin"].find((dir) => dirs.includes(dir) && existsSync(dir) && writable(dir));
  const dir = preferred ?? join(homedir(), ".local", "bin");
  mkdirSync(dir, { recursive: true });
  const target = join(dir, "garden");
  copyFileSync(source, target);
  chmodSync(target, 0o755);
  return { path: target, onPath: dirs.includes(dir) };
}

async function findClaude(): Promise<string | null> {
  await readLoginPath();
  const which = await run("/usr/bin/which", ["claude"]);
  if (which.ok && which.out) return which.out.split("\n")[0] ?? null;
  for (const candidate of [join(homedir(), ".claude", "local", "claude"), join(homedir(), ".local", "bin", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude"]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** Copy the plugin next to the app's data, point its MCP server at this app's garden, install/update it. */
async function installPlugin(): Promise<{ installed: boolean; detail: string }> {
  const source = join(resourcesDir(), "claude-plugin");
  if (!existsSync(source)) throw new Error(`the Claude Code plugin isn't in this build (${source})`);
  const target = join(app.getPath("userData"), "claude-plugin");
  rmSync(target, { recursive: true, force: true });
  cpSync(source, target, { recursive: true });
  writeFileSync(
    join(target, "plugins", PLUGIN, ".mcp.json"),
    `${JSON.stringify({ mcpServers: { garden: { type: "http", url: `${getAppOrigin()}/api/mcp` } } }, null, 2)}\n`,
  );

  const claude = await findClaude();
  if (!claude) {
    return { installed: false, detail: `Claude Code wasn't found. Install it, then choose Connect Claude Code… again (or run: claude plugin marketplace add "${target}").` };
  }
  const added = await run(claude, ["plugin", "marketplace", "add", target]);
  if (!added.ok) {
    // Already added (a re-run): refresh it from the copy we just wrote.
    const updated = await run(claude, ["plugin", "marketplace", "update", MARKETPLACE]);
    if (!updated.ok) return { installed: false, detail: `claude plugin marketplace add failed: ${added.out.slice(0, 300)}` };
  }
  const id = `${PLUGIN}@${MARKETPLACE}`;
  const installed = await run(claude, ["plugin", "install", id], 120_000);
  if (!installed.ok) {
    const updated = await run(claude, ["plugin", "update", id], 120_000);
    if (!updated.ok) return { installed: false, detail: `claude plugin install failed: ${installed.out.slice(0, 300)}` };
  }
  return { installed: true, detail: "The Digital Garden plugin is installed in Claude Code (skill: live-demos; MCP server: garden). Start a new Claude Code session to load it; the first garden tool call asks you to sign in." };
}

export async function connectClaudeCode(): Promise<void> {
  const lines: string[] = [];
  let failed = false;
  try {
    const cli = await installCli();
    lines.push(
      cli.onPath
        ? `Installed the garden command at ${cli.path}.`
        : `Installed the garden command at ${cli.path}. Add that folder to your PATH (e.g. in ~/.zshrc: export PATH="$HOME/.local/bin:$PATH").`,
    );
  } catch (error) {
    failed = true;
    lines.push(`The garden command: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    const plugin = await installPlugin();
    if (!plugin.installed) failed = true;
    lines.push(plugin.detail);
  } catch (error) {
    failed = true;
    lines.push(`The Claude Code plugin: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!finderHelperAvailable()) {
    lines.push("This build has no Finder integration, so `garden publish-demo` and `garden locate` won't work until the Finder location is set up.");
  }
  await dialog.showMessageBox({
    type: failed ? "warning" : "info",
    buttons: ["OK"],
    message: failed ? "Claude Code is partly connected" : "Claude Code is connected",
    detail: lines.join("\n\n"),
  });
}
