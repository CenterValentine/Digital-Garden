/**
 * The native menu (DESKTOP-APP-PLAN M1).
 *
 * Replacing Electron's default menu means owning the standard roles too. The
 * Edit roles are what make ⌘C / ⌘V / ⌘Z / ⌘A work in the editor, so they must
 * stay. App items sit on top: browser sign-in, a new window, open the current
 * page in the default browser.
 *
 * NOT in M1: menu items that drive web actions (new note, search, toggle
 * sidebar). The web app has no central command registry (shortcuts are
 * per-component keydown listeners), so `native:command` waits for that registry
 * in M2. Then the ⌘W question too: today it closes the window (macOS standard);
 * the web's close-tab shortcut (#223) may want it.
 */

import { BrowserWindow, Menu, app, shell, type MenuItemConstructorOptions } from "electron";
import { getAppUrl, isAppOrigin } from "../shared/config";
import { startBrowserSignIn } from "./auth-handoff";
import { finderHelperAvailable, unlinkFinder } from "./finder";
import { connectClaudeCode } from "./claude-code";

export function installAppMenu(openWindow: (url: string) => void): void {
  const focused = () => BrowserWindow.getFocusedWindow();

  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        {
          label: "Sign In with Browser…",
          click: () => void startBrowserSignIn().catch((e: unknown) => console.error("[menu] sign-in:", e)),
        },
        {
          label: "Remove My Garden from Finder…",
          enabled: finderHelperAvailable(),
          click: () => void unlinkFinder(),
        },
        {
          // LIVE-DEMOS-PLAN §14.7: the `garden` command + the Digital Garden Claude Code plugin.
          label: "Connect Claude Code…",
          click: () => void connectClaudeCode().catch((e: unknown) => console.error("[menu] connect claude code:", e)),
        },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        { label: "New Window", accelerator: "CmdOrCtrl+Shift+N", click: () => openWindow(getAppUrl()) },
        {
          label: "Open in Browser",
          accelerator: "CmdOrCtrl+Shift+O",
          click: () => {
            const url = focused()?.webContents.getURL();
            // Only our own pages: never hand an arbitrary loaded URL to the OS.
            if (url && isAppOrigin(url)) void shell.openExternal(url);
          },
        },
        { type: "separator" },
        { role: "close" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        {
          label: "Back",
          accelerator: "CmdOrCtrl+[",
          click: () => focused()?.webContents.navigationHistory.goBack(),
        },
        {
          label: "Forward",
          accelerator: "CmdOrCtrl+]",
          click: () => focused()?.webContents.navigationHistory.goForward(),
        },
        { type: "separator" },
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        {
          label: "Digital Garden Help",
          click: () => openWindow(new URL("/help", getAppUrl()).toString()),
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
