/**
 * The garden in Finder: the app's side of the File Provider lifecycle
 * (FILE-PROVIDER-PLAN; DESKTOP-APP-PLAN D6–D8). Everything goes through the
 * helper the packaged app ships at Contents/MacOS/garden-fp. Its contract:
 * one JSON object on stdout, exit 0 on success, 1 on failure; secrets only on
 * stdin, never argv.
 *
 *   after sign-in    --configure <origin> (token on stdin) → --register-domain
 *                    "My Garden" → --install-poller → --status
 *   every launch     --register-domain "My Garden" → --status (when configured)
 *   unlink           --remove-poller → --remove-domain (deletes this Mac's copy)
 *
 * A new location is OFF until the user switches it on in System Settings, and
 * Finder hangs on it until then, so `--status` drives a one-time prompt.
 * In dev there is no helper unless DG_GARDEN_FP points at one; every call then
 * returns null and the app behaves as if Finder sync isn't set up.
 */

import { dialog, shell } from "electron";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAppOrigin } from "../shared/config";

export const FINDER_LOCATION_NAME = "My Garden";
/** Closest known deep link to Login Items & Extensions; owner verifies it lands on File Providers. */
const EXTENSION_SETTINGS_URL = "x-apple.systempreferences:com.apple.LoginItems-Settings.extension";

export interface HelperResult {
  ok: boolean;
  error?: string;
  [key: string]: unknown;
}

export interface FinderStatus extends HelperResult {
  registered?: boolean;
  userEnabled?: boolean;
  configured?: boolean;
  /** SMAppService.Status: 0 notRegistered, 1 enabled, 2 requiresApproval, 3 notFound. */
  poller?: number;
}

function helperPath(): string | null {
  const path = process.env.DG_GARDEN_FP?.trim() || join(dirname(process.execPath), "garden-fp");
  return process.platform === "darwin" && existsSync(path) ? path : null;
}

export function finderHelperAvailable(): boolean {
  return helperPath() !== null;
}

/** Run one helper command. Null when there's no helper; otherwise its parsed JSON (ok:false on any failure). */
export async function runHelper(args: string[], stdin?: string): Promise<HelperResult | null> {
  const helper = helperPath();
  if (!helper) return null;
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(helper, args, { stdio: [stdin === undefined ? "ignore" : "pipe", "pipe", "ignore"] });
      let out = "";
      child.stdout?.on("data", (chunk: Buffer) => (out += chunk.toString("utf8")));
      child.once("error", reject);
      child.once("close", () => resolve(out));
      // --configure reads stdin until EOF: write, then close.
      if (stdin !== undefined) child.stdin?.end(stdin);
    });
    return JSON.parse(stdout.trim().split("\n").pop() ?? "") as HelperResult;
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** After a successful "Link this Mac": hand over the token and bring the location up. */
export async function setUpFinderAfterSignIn(syncToken: string): Promise<void> {
  const configured = await runHelper(["--configure", getAppOrigin()], syncToken);
  if (!configured) return; // no helper (dev build)
  if (!configured.ok) throw new Error(`garden-fp --configure: ${configured.error ?? "failed"}`);
  log("--register-domain", await runHelper(["--register-domain", FINDER_LOCATION_NAME]));
  log("--install-poller", await runHelper(["--install-poller"]));
  await promptIfLocationOff(await finderStatus());
}

/** On launch: keep the location present and named (idempotent), if this Mac is linked. */
export async function refreshFinderOnLaunch(): Promise<void> {
  const status = await finderStatus();
  if (!status?.ok || !status.configured) return;
  log("--register-domain", await runHelper(["--register-domain", FINDER_LOCATION_NAME]));
  await promptIfLocationOff(await finderStatus());
}

/** Unlink: stop the poller and remove the location. Confirmed first: unsynced local files are lost. */
export async function unlinkFinder(): Promise<boolean> {
  if (!finderHelperAvailable()) return false;
  const { response } = await dialog.showMessageBox({
    type: "warning",
    buttons: ["Remove My Garden", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message: `Remove "${FINDER_LOCATION_NAME}" from Finder on this Mac?`,
    detail:
      "Your garden stays in Digital Garden. This Mac's Finder copy is deleted, including anything that hasn't finished uploading. " +
      "To also revoke this Mac's sync token, use Settings → MCP.",
  });
  if (response !== 0) return false;
  log("--remove-poller", await runHelper(["--remove-poller"]));
  log("--remove-domain", await runHelper(["--remove-domain"]));
  return true;
}

export async function finderStatus(): Promise<FinderStatus | null> {
  return (await runHelper(["--status"])) as FinderStatus | null;
}

let promptedThisRun = false;

async function promptIfLocationOff(status: FinderStatus | null): Promise<void> {
  if (!status?.ok || !status.registered || status.userEnabled !== false || promptedThisRun) return;
  promptedThisRun = true;
  const { response } = await dialog.showMessageBox({
    type: "info",
    buttons: ["Open System Settings", "Later"],
    defaultId: 0,
    cancelId: 1,
    message: `Turn on "${FINDER_LOCATION_NAME}" to see your garden in Finder`,
    detail:
      "In System Settings → General → Login Items & Extensions → File Providers, switch on Digital Garden. " +
      "Until then, Finder can't open the location.",
  });
  if (response === 0) void shell.openExternal(EXTENSION_SETTINGS_URL);
}

function log(command: string, result: HelperResult | null): void {
  if (result && !result.ok) console.warn(`[finder] garden-fp ${command} failed:`, result.error);
  else if (result) console.info(`[finder] garden-fp ${command}:`, JSON.stringify(result));
}
