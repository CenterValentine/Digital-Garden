/**
 * Remember the main window's size, position and maximized state across launches
 * (DESKTOP-APP-PLAN M1). Stored as JSON in userData. A saved position that no
 * longer lands on any display (an unplugged monitor) is dropped, so the window
 * never reopens off-screen.
 */

import { app, screen, type BrowserWindow, type Rectangle } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface SavedWindowState {
  bounds: Rectangle;
  maximized: boolean;
}

const file = () => join(app.getPath("userData"), "window-state.json");

export function loadWindowState(): SavedWindowState | null {
  try {
    const saved = JSON.parse(readFileSync(file(), "utf8")) as SavedWindowState;
    const { x, y, width, height } = saved.bounds;
    if (![x, y, width, height].every(Number.isFinite) || width < 200 || height < 200) return null;
    // Keep it only if its centre is on a connected display.
    const centre = { x: x + width / 2, y: y + height / 2 };
    const onScreen = screen.getAllDisplays().some(({ workArea: a }) =>
      centre.x >= a.x && centre.x <= a.x + a.width && centre.y >= a.y && centre.y <= a.y + a.height,
    );
    return onScreen ? saved : null;
  } catch {
    return null;
  }
}

/** Save on resize/move (debounced) and on close. */
export function trackWindowState(win: BrowserWindow): void {
  let timer: NodeJS.Timeout | null = null;
  const save = () => {
    if (win.isDestroyed()) return;
    const state: SavedWindowState = { bounds: win.getNormalBounds(), maximized: win.isMaximized() };
    try {
      writeFileSync(file(), JSON.stringify(state));
    } catch {
      // Non-fatal: the window just opens at the default size next time.
    }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, 500);
  };
  win.on("resize", schedule);
  win.on("move", schedule);
  win.on("close", () => {
    if (timer) clearTimeout(timer);
    save();
  });
}
