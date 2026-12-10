/**
 * Menu bar item (DESKTOP-APP-PLAN M2): Quick Capture, Today's Note, Open Digital
 * Garden, Quit. It also keeps capture reachable when another app holds the
 * hotkey.
 *
 * Shows a text title for now (nativeImage.createEmpty + setTitle). A proper
 * monochrome template icon is a design follow-up.
 */

import { Menu, Tray, app, nativeImage } from "electron";
import { getAppOrigin } from "../shared/config";
import { captureShortcut, clipScreen, clipShortcut, showCapture } from "./capture";

let tray: Tray | null = null; // module-level so it isn't garbage-collected

export function setUpTray(openInMainWindow: (url: string | null) => void): void {
  if (tray) return;
  tray = new Tray(nativeImage.createEmpty());
  tray.setTitle("❀");
  tray.setToolTip("Digital Garden");

  const shortcut = captureShortcut();
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: "Quick Capture",
        // Display only: the global shortcut is registered in capture.ts.
        accelerator: shortcut ?? undefined,
        registerAccelerator: false,
        click: () => showCapture(),
      },
      {
        label: "Clip Screen…",
        accelerator: clipShortcut() ?? undefined,
        registerAccelerator: false,
        click: () => void clipScreen(),
      },
      {
        label: "Today's Note",
        click: () => openInMainWindow(new URL("/desktop/today", getAppOrigin()).toString()),
      },
      { label: "Open Digital Garden", click: () => openInMainWindow(null) },
      { type: "separator" },
      { label: "Quit Digital Garden", click: () => app.quit() },
    ]),
  );
}
