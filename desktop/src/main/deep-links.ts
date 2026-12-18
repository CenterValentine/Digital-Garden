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
 * the app), so requests are queued until a window exists.
 *
 * WHICH WINDOW. A link may name a workspace (`digitalgarden://open/<id>/<workspace>`;
 * none means Main). Content for a workspace a window already shows opens in THAT
 * window; content for a workspace no window shows opens a NEW window on it. Two
 * windows on one workspace stay possible (you open the second yourself); only the
 * automatic choice avoids them (shared/deep-link-routing.ts, `routeOpen`).
 *
 * HOW. Every route ends in a workspace page:
 *   - in place, when that page said it is listening
 *     (`web:open-content-ready`): `native:open-content` → the page's open router
 *     (`requestOpenContent`), no reload (MCP-APPS-PLAN §1.2);
 *   - otherwise by loading `/content?content=<id>&workspace=<ref>&arrange=1` (cold
 *     launch, another page, signed out).
 * A Finder file names no workspace and goes wherever the person already is.
 */

import { BrowserWindow, app, dialog } from "electron";
import { noteUrl } from "../shared/config";
import {
  parseOpenLink,
  routeOpen,
  type OpenTarget,
  type WindowWorkspace,
} from "../shared/deep-link-routing";
import { activeWorkspaceOf, canOpenContentInPlace, sendToWeb } from "./bridge";
import { isCaptureWindow } from "./capture";
import { runHelper } from "./finder";
import { createMainWindow } from "./windows";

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
 * `digitalgarden://open/<uuid>[/<workspace>]` → the content id, or null. Exported
 * for the desktop check script; anything else (other verbs, non-UUIDs, other
 * schemes) is refused rather than guessed at.
 */
export function contentIdFromDeepLink(raw: string): string | null {
  return parseOpenLink(raw)?.contentId ?? null;
}

/** The windows a link may open in: app windows that have said which workspace they show. */
function reportedWindows(): WindowWorkspace[] {
  const focused = BrowserWindow.getFocusedWindow();
  const out: WindowWorkspace[] = [];
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || isCaptureWindow(win) || !canOpenContentInPlace(win.webContents)) continue;
    const workspace = activeWorkspaceOf(win.webContents);
    if (workspace) out.push({ windowId: win.id, workspaceId: workspace.id, isMain: workspace.isMain, focused: win.id === focused?.id });
  }
  return out;
}

function reveal(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

async function route(request: OpenRequest): Promise<void> {
  const target: OpenTarget | null =
    request.kind === "url"
      ? parseOpenLink(request.url)
      : await resolveFile(request.path).then((id) => (id ? { contentId: id, workspace: undefined } : null));
  if (!target) {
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
  const { contentId, workspace } = target;

  const decision = routeOpen(target, reportedWindows());
  if (decision.kind === "in-place") {
    const win = BrowserWindow.fromId(decision.windowId);
    if (win && canOpenContentInPlace(win.webContents)) {
      console.info(`[deep-links] open ${contentId} in place (${request.kind}, window ${win.id})`);
      sendToWeb(win.webContents, { type: "native:open-content", contentId, ...(workspace ? { workspace } : {}) });
      reveal(win);
      return;
    }
  }
  if (decision.kind === "new-window") {
    // Every window shows some other workspace: this one gets its own.
    console.info(`[deep-links] open ${contentId} in a new window (${request.kind}, workspace ${workspace})`);
    reveal(createMainWindow({ url: noteUrl(contentId, workspace), rememberState: false }));
    return;
  }
  // Nothing has reported yet (cold launch, another page, signed out): load the link into the window we have.
  const win = getWindow();
  if (!win) return;
  console.info(`[deep-links] open ${contentId} by loading (${request.kind})`);
  void win.loadURL(noteUrl(contentId, workspace));
  reveal(win);
}

/** `garden-fp --resolve <path>` → contentId, via the helper's one-line JSON contract. */
async function resolveFile(path: string): Promise<string | null> {
  const result = await runHelper(["--resolve", path]);
  const contentId = result?.ok ? result.contentId : undefined;
  return typeof contentId === "string" && UUID.test(contentId) ? contentId.toLowerCase() : null;
}
