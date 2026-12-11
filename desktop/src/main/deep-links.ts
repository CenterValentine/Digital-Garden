/**
 * One router for everything that asks the app to open something (DESKTOP-APP-PLAN
 * M1, D8):
 *
 *   digitalgarden://open/<contentId>   from Calendar, Mail, Raycast, a note link…
 *   a .dgnote / .dgchat / .dgworkflow  double-clicked in Finder (app.on("open-file")),
 *                                      resolved to a content id by the File Provider
 *                                      helper: `garden-fp --resolve <path>`
 *
 * Both events can fire BEFORE `ready` (macOS delivers the URL or file that launched
 * the app), so requests are queued until a window exists. Every route ends in the
 * main window's workspace:
 *   - in place, when the workspace page said it is listening
 *     (`web:open-content-ready`): `native:open-content` → the page's open router
 *     (`requestOpenContent`), no reload (MCP-APPS-PLAN §1.2);
 *   - otherwise by loading `/content?content=<id>` (cold launch, another page,
 *     signed out).
 */

import { BrowserWindow, app, dialog } from "electron";
import { noteUrl } from "../shared/config";
import { canOpenContentInPlace, sendToWeb } from "./bridge";
import { runHelper } from "./finder";

export const URL_SCHEME = "digitalgarden";

type OpenRequest = { kind: "url"; url: string } | { kind: "file"; path: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let ready = false;
const queue: OpenRequest[] = [];
let getWindow: () => BrowserWindow | null = () => null;

/** Call at module load, BEFORE app is ready, so launch-time events aren't lost. */
export function registerOpenHandlers(): void {
  app.on("open-url", (event, url) => {
    event.preventDefault();
    enqueue({ kind: "url", url });
  });
  app.on("open-file", (event, path) => {
    event.preventDefault();
    enqueue({ kind: "file", path });
  });
}

/** Call once the main window can be shown. Drains anything queued at launch. */
export function startRouting(windowProvider: () => BrowserWindow | null): void {
  getWindow = windowProvider;
  // Packaged builds declare the scheme in Info.plist (electron-builder `protocols`);
  // this also claims it for the current binary in dev.
  if (!app.isDefaultProtocolClient(URL_SCHEME)) app.setAsDefaultProtocolClient(URL_SCHEME);
  ready = true;
  for (const request of queue.splice(0)) void route(request);
}

export function isDeepLink(url: string): boolean {
  return url.startsWith(`${URL_SCHEME}:`);
}

/** Route a digitalgarden:// URL clicked inside the app (navigation or window.open). */
export function openDeepLink(url: string): void {
  enqueue({ kind: "url", url });
}

function enqueue(request: OpenRequest): void {
  if (ready) void route(request);
  else queue.push(request);
}

/**
 * `digitalgarden://open/<uuid>` → the content id, or null. Exported for the
 * desktop check script; anything else (other verbs, non-UUIDs, other schemes) is
 * refused rather than guessed at.
 */
export function contentIdFromDeepLink(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== `${URL_SCHEME}:`) return null;
  // digitalgarden://open/<id> parses as host "open", pathname "/<id>".
  const id = url.pathname.replace(/^\/+/, "");
  return url.hostname === "open" && UUID.test(id) ? id.toLowerCase() : null;
}

async function route(request: OpenRequest): Promise<void> {
  const contentId =
    request.kind === "url" ? contentIdFromDeepLink(request.url) : await resolveFile(request.path);
  if (!contentId) {
    if (request.kind === "file") {
      void dialog.showMessageBox({
        type: "info",
        message: "This file isn't in your garden",
        detail: "Digital Garden can open files from the My Garden location in Finder.",
      });
    } else {
      console.warn("[deep-links] ignored:", request.url);
    }
    return;
  }
  const win = getWindow();
  if (!win) return;
  if (canOpenContentInPlace(win.webContents)) {
    console.info(`[deep-links] open ${contentId} in place (${request.kind})`);
    sendToWeb(win.webContents, { type: "native:open-content", contentId });
  } else {
    console.info(`[deep-links] open ${contentId} by loading (${request.kind})`);
    void win.loadURL(noteUrl(contentId));
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** `garden-fp --resolve <path>` → contentId, via the helper's one-line JSON contract. */
async function resolveFile(path: string): Promise<string | null> {
  const result = await runHelper(["--resolve", path]);
  const contentId = result?.ok ? result.contentId : undefined;
  return typeof contentId === "string" && UUID.test(contentId) ? contentId.toLowerCase() : null;
}
