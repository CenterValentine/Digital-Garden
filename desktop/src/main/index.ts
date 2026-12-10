import { BrowserWindow, app, session, shell } from "electron";
import { join } from "node:path";
import { SESSION_PARTITION, getAppOrigin, isAppOrigin } from "../shared/config";
import { announceReadyOnLoad, registerBridge } from "./bridge";
import { isDeepLink, openDeepLink, registerOpenHandlers, startRouting } from "./deep-links";
import { isCaptureWindow, setUpQuickCapture } from "./capture";
import { refreshFinderOnLaunch } from "./finder";
import { installAppMenu } from "./menu";
import { setUpTray } from "./tray";
import { classifyNavigation } from "./navigation";
import { appWebPreferences, createMainWindow } from "./windows";

/**
 * Permissions the web app may use, and only from its own origin:
 *   media                      — microphone for speech-to-text (lib/domain/ai/transcribe)
 *   clipboard-sanitized-write  — copy buttons (navigator.clipboard.writeText)
 *   clipboard-read             — paste-from-clipboard actions in the editor
 *   notifications              — web Notifications until M2's native `web:notify`
 *   fullscreen                 — reader / presentation modes
 * Everything else (geolocation, camera-only capture, HID, serial, midi …) is denied.
 */
const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set([
  "media",
  "clipboard-sanitized-write",
  "clipboard-read",
  "notifications",
  "fullscreen",
]);

let mainWindow: BrowserWindow | null = null;

function hardenSession(): void {
  const garden = session.fromPartition(SESSION_PARTITION);
  garden.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(ALLOWED_PERMISSIONS.has(permission) && isAppOrigin(details.requestingUrl));
  });
  garden.setPermissionCheckHandler((_contents, permission, requestingOrigin) => {
    return ALLOWED_PERMISSIONS.has(permission) && requestingOrigin === getAppOrigin();
  });
}

/** Applies the navigation policy to EVERY webContents, including popups. */
function hardenWebContents(): void {
  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());

    contents.on("will-navigate", (event, url) => {
      // A digitalgarden:// link inside the app routes like one from outside it.
      if (isDeepLink(url)) {
        event.preventDefault();
        openDeepLink(url);
        return;
      }
      const target = classifyNavigation(url, getAppOrigin(), "navigate");
      if (target === "stay") return;
      event.preventDefault();
      if (target === "system-browser") void shell.openExternal(url);
    });

    contents.setWindowOpenHandler(({ url }) => {
      if (isDeepLink(url)) {
        openDeepLink(url);
        return { action: "deny" };
      }
      const target = classifyNavigation(url, getAppOrigin(), "window-open");
      if (target === "app-window") {
        return { action: "allow", overrideBrowserWindowOptions: { webPreferences: appWebPreferences() } };
      }
      if (target === "system-browser") void shell.openExternal(url);
      return { action: "deny" };
    });

    announceReadyOnLoad(contents);
  });
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
    mainWindow.on("closed", () => (mainWindow = null));
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/** Bring the main window forward, optionally loading a URL in it (menu bar item). */
function openInMainWindow(url: string | null): void {
  showMainWindow();
  if (url && mainWindow && !mainWindow.isDestroyed()) void mainWindow.loadURL(url);
  app.focus({ steal: true });
}

// Dev builds get their own profile. Electron names the profile folder from
// package.json "name" (digital-garden-desktop), not electron-builder's
// productName, so the installed app and `npm run dev` shared ONE profile: the same
// cookies and window state, and the same single-instance lock. A dev copy
// silently quit while the installed app was open (found in M2). The installed
// app's profile stays where it is, so nobody is signed out.
if (!app.isPackaged) {
  app.setPath("userData", join(app.getPath("appData"), "digital-garden-desktop-dev"));
}

// One running instance owns the session partition and (in M1) the deep-link scheme.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showMainWindow);
  // Before `ready`: macOS delivers the URL/file that launched the app early.
  registerOpenHandlers();

  app.whenReady().then(() => {
    // The packaged app's icon comes from build/icon.icns (electron-builder). In dev
    // the process is the stock Electron binary, so set the Dock icon by hand.
    // out/main/index.js → ../../build/icon.png; regenerate with scripts/make-icon.mjs.
    if (!app.isPackaged) app.dock?.setIcon(join(__dirname, "../../build/icon.png"));
    hardenSession();
    hardenWebContents();
    registerBridge();
    installAppMenu((url) => void createMainWindow({ url, rememberState: false }));
    showMainWindow();
    // Keep "My Garden" present and named in Finder if this Mac is linked (no-op in dev).
    void refreshFinderOnLaunch().catch((e: unknown) => console.warn("[finder] launch refresh:", e));
    // A deep link with every window closed (macOS keeps the app running) reopens one.
    startRouting(() => {
      showMainWindow();
      return mainWindow;
    });
    // Global hotkey + warm capture window, and the menu bar item (M2).
    setUpQuickCapture();
    setUpTray(openInMainWindow);

    // macOS: clicking the Dock icon with no main window reopens it. Check the main
    // window itself: the warm (hidden) capture window always counts as "a window".
    app.on("activate", () => {
      const others = BrowserWindow.getAllWindows().filter((w) => !isCaptureWindow(w) && w.isVisible());
      if (!mainWindow || mainWindow.isDestroyed() || others.length === 0) showMainWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
