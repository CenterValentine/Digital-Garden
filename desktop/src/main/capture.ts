/**
 * Quick capture (DESKTOP-APP-PLAN M2, the north-star): a global hotkey from any
 * app shows a small always-on-top window; what you type (and any screen clips)
 * lands in today's daily note or a picked note. The window is the web page
 * /desktop/capture (nothing native beyond the window); this module owns the
 * hotkeys, the window, show/hide/resize, and the screen clip.
 *
 * The window is created once and kept warm (hidden, not closed), so the hotkey
 * opens it instantly. It hides on Esc / save (`web:capture-close`, bridge.ts) and
 * when it loses focus, like Spotlight, except while a clip is being taken.
 */

import { BrowserWindow, app, globalShortcut, nativeImage, screen } from "electron";
import { spawn } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { getAppOrigin } from "../shared/config";
import { sendToWeb } from "./bridge";
import { appWebPreferences } from "./windows";

/**
 * ⌥⇧Space. The obvious alternatives are taken on macOS: ⌘Space (Spotlight),
 * ⌃Space / ⌃⌥Space (input sources), ⌘⌥Space (Finder search window).
 * Overridable with DG_CAPTURE_SHORTCUT (an Electron accelerator string).
 */
export const DEFAULT_CAPTURE_SHORTCUT = "Alt+Shift+Space";
/**
 * ⌃⌥⇧4, echoing macOS's ⇧⌘4 region screenshot. Every ⌥⇧+key combination types
 * a character on some layout, so a global ⌥⇧4 would swallow it everywhere; the
 * extra ⌃ keeps it out of typing. Overridable with DG_CLIP_SHORTCUT.
 */
export const DEFAULT_CLIP_SHORTCUT = "Control+Alt+Shift+4";

const WIDTH = 640;
const HEIGHT = 260;
const MIN_HEIGHT = 200;
const MAX_HEIGHT = 640;
/**
 * Clips are uploaded through a Vercel function, whose request bodies are capped
 * at 4.5 MB. Keep the image comfortably under it with multipart overhead.
 */
const MAX_CLIP_BYTES = 3.5 * 1024 * 1024;
const MAX_CLIP_WIDTH = 2560;

let captureWindow: BrowserWindow | null = null;
let registeredShortcut: string | null = null;
let registeredClipShortcut: string | null = null;
let clipping = false;

export function isCaptureWindow(win: BrowserWindow): boolean {
  return captureWindow !== null && win === captureWindow;
}

/** The capture accelerator in use, or null if another app already holds it. */
export function captureShortcut(): string | null {
  return registeredShortcut;
}

/** The clip accelerator in use, or null if another app already holds it. */
export function clipShortcut(): string | null {
  return registeredClipShortcut;
}

/** Register both hotkeys and warm the window. */
export function setUpQuickCapture(): void {
  const capture = process.env.DG_CAPTURE_SHORTCUT?.trim() || DEFAULT_CAPTURE_SHORTCUT;
  registeredShortcut = globalShortcut.register(capture, toggleCapture) ? capture : null;
  if (!registeredShortcut) {
    console.warn(`[capture] ${capture} is held by another app; capture stays available from the menu bar.`);
  }
  if (process.platform === "darwin") {
    const clip = process.env.DG_CLIP_SHORTCUT?.trim() || DEFAULT_CLIP_SHORTCUT;
    registeredClipShortcut = globalShortcut.register(clip, () => void clipScreen()) ? clip : null;
    if (!registeredClipShortcut) console.warn(`[capture] ${clip} is held by another app; use the menu bar.`);
  }
  app.on("will-quit", () => globalShortcut.unregisterAll());
  // Warm the window up front so the first hotkey press is instant.
  ensureWindow();
}

export function toggleCapture(): void {
  const win = ensureWindow();
  if (win.isVisible() && win.isFocused()) hideCapture();
  else showCapture();
}

export function showCapture(): void {
  const win = ensureWindow();
  // Centre horizontally on the display under the pointer, a third of the way down,
  // so it appears where the user is working, like Spotlight.
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  win.setBounds({
    x: Math.round(workArea.x + (workArea.width - WIDTH) / 2),
    y: Math.round(workArea.y + workArea.height / 3 - HEIGHT / 2),
    width: WIDTH,
    height: HEIGHT,
  });
  win.show();
  win.focus();
  sendToWeb(win.webContents, { type: "native:capture-shown" });
}

export function hideCapture(): void {
  if (captureWindow && !captureWindow.isDestroyed() && captureWindow.isVisible()) {
    captureWindow.hide();
    // Give focus back to whatever app the user came from.
    if (process.platform === "darwin" && BrowserWindow.getAllWindows().every((w) => !w.isVisible())) {
      app.hide();
    }
  }
}

/** The page asks for more (or less) height, e.g. while the target picker is open. */
export function resizeCapture(height: number): void {
  if (!captureWindow || captureWindow.isDestroyed()) return;
  const clamped = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height)));
  const { x, y, width } = captureWindow.getBounds();
  captureWindow.setBounds({ x, y, width, height: clamped });
}

/**
 * macOS's own region selector (the ⇧⌘4 crosshair, via `screencapture -i`).
 * The capture window steps aside while the user selects, then comes back with
 * the clip attached. Esc in the selector leaves no file: the window just
 * returns (if it was open). The first use asks for Screen Recording permission;
 * without it macOS captures only the desktop picture.
 */
export async function clipScreen(): Promise<void> {
  if (clipping || process.platform !== "darwin") return;
  clipping = true;
  const win = ensureWindow();
  const wasVisible = win.isVisible();
  win.hide();
  const file = join(app.getPath("temp"), `dg-clip-${process.pid}-${Date.now()}.png`);
  try {
    await new Promise<void>((resolve) => {
      const child = spawn("/usr/sbin/screencapture", ["-i", "-x", "-t", "png", file], { stdio: "ignore" });
      child.once("close", () => resolve());
      child.once("error", () => resolve());
    });
    if (existsSync(file)) {
      showCapture();
      sendToWeb(win.webContents, { type: "native:capture-clip", dataUrl: clipDataUrl(file) });
    } else if (wasVisible) {
      showCapture();
    }
  } finally {
    clipping = false;
    rmSync(file, { force: true });
  }
}

/** PNG when it's small enough; otherwise downscale + JPEG to fit the upload cap. */
function clipDataUrl(file: string): string {
  let image = nativeImage.createFromPath(file);
  const png = image.toPNG();
  if (png.length <= MAX_CLIP_BYTES) return `data:image/png;base64,${png.toString("base64")}`;
  if (image.getSize().width > MAX_CLIP_WIDTH) image = image.resize({ width: MAX_CLIP_WIDTH, quality: "best" });
  let jpeg = image.toJPEG(85);
  if (jpeg.length > MAX_CLIP_BYTES) jpeg = image.toJPEG(65);
  return `data:image/jpeg;base64,${jpeg.toString("base64")}`;
}

function ensureWindow(): BrowserWindow {
  if (captureWindow && !captureWindow.isDestroyed()) return captureWindow;

  const win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    show: false,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    // Translucent macOS panel behind the page.
    vibrancy: "popover",
    visualEffectState: "active",
    webPreferences: appWebPreferences(),
  });
  // Above full-screen apps too, and on whichever Space the user is in.
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // The region selector takes focus while clipping: that blur must not hide us.
  win.on("blur", () => {
    if (!clipping) hideCapture();
  });
  win.on("closed", () => {
    if (captureWindow === win) captureWindow = null;
  });

  void win.loadURL(new URL("/desktop/capture", getAppOrigin()).toString());
  captureWindow = win;
  return win;
}
