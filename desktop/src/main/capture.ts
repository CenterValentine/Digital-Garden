/**
 * Quick capture (DESKTOP-APP-PLAN M2, the north-star): a global hotkey from any
 * app shows a small always-on-top window; what you type lands in today's daily
 * note. The window is the web page /desktop/capture (nothing native beyond the
 * window); this module owns the hotkey, the window, and show/hide.
 *
 * The window is created once and kept warm (hidden, not closed), so the hotkey
 * opens it instantly. It hides on Esc / save (`web:capture-close`, bridge.ts) and
 * when it loses focus, like Spotlight.
 */

import { BrowserWindow, app, globalShortcut, screen } from "electron";
import { getAppOrigin } from "../shared/config";
import { sendToWeb } from "./bridge";
import { appWebPreferences } from "./windows";

/**
 * ⌥⇧Space. The obvious alternatives are taken on macOS: ⌘Space (Spotlight),
 * ⌃Space / ⌃⌥Space (input sources), ⌘⌥Space (Finder search window).
 * Overridable with DG_CAPTURE_SHORTCUT (an Electron accelerator string).
 */
export const DEFAULT_CAPTURE_SHORTCUT = "Alt+Shift+Space";

const WIDTH = 620;
const HEIGHT = 220;

let captureWindow: BrowserWindow | null = null;
let registeredShortcut: string | null = null;

export function isCaptureWindow(win: BrowserWindow): boolean {
  return captureWindow !== null && win === captureWindow;
}

/** The accelerator in use, or null if another app already holds it. */
export function captureShortcut(): string | null {
  return registeredShortcut;
}

/** Register the hotkey. Returns the accelerator, or null if it was already taken. */
export function setUpQuickCapture(): string | null {
  const accelerator = process.env.DG_CAPTURE_SHORTCUT?.trim() || DEFAULT_CAPTURE_SHORTCUT;
  registeredShortcut = globalShortcut.register(accelerator, toggleCapture) ? accelerator : null;
  if (!registeredShortcut) {
    console.warn(`[capture] ${accelerator} is held by another app; capture stays available from the menu bar.`);
  }
  app.on("will-quit", () => globalShortcut.unregisterAll());
  // Warm the window up front so the first hotkey press is instant.
  ensureWindow();
  return registeredShortcut;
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
    // Translucent macOS panel behind the page; the page's own background shows through
    // only where it's transparent.
    vibrancy: "popover",
    visualEffectState: "active",
    webPreferences: appWebPreferences(),
  });
  // Above full-screen apps too, and on whichever Space the user is in.
  win.setAlwaysOnTop(true, "floating");
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.on("blur", () => hideCapture());
  win.on("closed", () => {
    if (captureWindow === win) captureWindow = null;
  });

  void win.loadURL(new URL("/desktop/capture", getAppOrigin()).toString());
  captureWindow = win;
  return win;
}
