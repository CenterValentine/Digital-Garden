import { BrowserWindow, app, ipcMain, shell, type WebContents } from "electron";
import { isAppOrigin } from "../shared/config";
import { classifyChatUrl } from "../shared/chat-link";
import { startBrowserSignIn } from "./auth-handoff";
import { activateChatApp } from "./chat-app";
import { clipScreen, hideCapture, isCaptureWindow, resizeCapture } from "./capture";
import {
  DESKTOP_CAPABILITIES,
  IPC_CHANNELS,
  parseWebToNativeMessage,
  type NativeToWebMessage,
} from "../shared/messages";

/**
 * Pages that said they can open content in place (`web:open-content-ready`).
 * Cleared on every full navigation of the page, so a reload never inherits a
 * stale "ready" from the document it replaced.
 */
const openContentReady = new WeakSet<WebContents>();

/**
 * The workspace each page says it is showing (`web:active-workspace`). Cleared on
 * every full navigation, like the ready flag: a reload re-announces it.
 */
const activeWorkspaces = new WeakMap<WebContents, { id: string; isMain: boolean }>();

/** The workspace this page is showing, or null when it has not said (still loading, signed out). */
export function activeWorkspaceOf(contents: WebContents): { id: string; isMain: boolean } | null {
  return contents.isDestroyed() ? null : (activeWorkspaces.get(contents) ?? null);
}

/** True when a deep link can be handed to this page instead of reloading it. */
export function canOpenContentInPlace(contents: WebContents): boolean {
  return !contents.isDestroyed() && openContentReady.has(contents) && isAppOrigin(contents.getURL());
}

/**
 * Main-process side of the bridge. The preload's origin gate is defense in
 * depth; THIS check is the authoritative one: every message's sender frame
 * must be the top frame of a page on the app origin.
 */
export function registerBridge(): void {
  ipcMain.on(IPC_CHANNELS.webToNative, (event, raw: unknown) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent !== null || !isAppOrigin(frame.url)) return;

    const message = parseWebToNativeMessage(raw);
    if (!message) return;

    switch (message.type) {
      case "web:open-external-url": {
        // Only web schemes + mail leave via the OS; never file:, smb:, custom handlers.
        if (/^(https?:|mailto:)/i.test(message.url)) void shell.openExternal(message.url);
        return;
      }
      case "web:open-chat-link": {
        // The one custom-scheme address allowed out: a private AI-chat address in
        // exactly the forms the allowlist names. Anything else (a share link, a
        // different host, an extra query) is dropped, so a page cannot use this to
        // launch an arbitrary handler.
        const chat = classifyChatUrl(message.url);
        if (chat) void shell.openExternal(chat.href);
        return;
      }
      case "web:activate-chat-app": {
        // Only a vendor name crossed the bridge (the parser refuses anything else);
        // which app that means, and how it is brought forward, is chat-app.ts's own.
        activateChatApp(message.vendor);
        return;
      }
      case "web:set-title": {
        BrowserWindow.fromWebContents(event.sender)?.setTitle(message.title);
        return;
      }
      case "web:start-browser-sign-in": {
        startBrowserSignIn().catch((error: unknown) =>
          console.error("[bridge] browser sign-in failed to start:", error),
        );
        return;
      }
      case "web:open-content-ready": {
        if (message.ready) openContentReady.add(event.sender);
        else openContentReady.delete(event.sender);
        return;
      }
      case "web:active-workspace": {
        if (message.workspace) activeWorkspaces.set(event.sender, message.workspace);
        else activeWorkspaces.delete(event.sender);
        return;
      }
      case "web:capture-close":
      case "web:capture-clip":
      case "web:capture-resize": {
        // Only the capture window may drive the capture window.
        const sender = BrowserWindow.fromWebContents(event.sender);
        if (!sender || !isCaptureWindow(sender)) return;
        if (message.type === "web:capture-close") hideCapture();
        else if (message.type === "web:capture-clip") void clipScreen();
        else resizeCapture(message.height);
        return;
      }
    }
  });
}

export function sendToWeb(contents: WebContents, message: NativeToWebMessage): void {
  if (!contents.isDestroyed()) contents.send(IPC_CHANNELS.nativeToWeb, message);
}

/** Announce the shell after each app-origin page load (a full reload re-mounts listeners). */
export function announceReadyOnLoad(contents: WebContents): void {
  // A full navigation replaces the page, and with it the listener that said ready.
  contents.on("did-start-navigation", (details) => {
    if (details.isMainFrame && !details.isSameDocument) {
      openContentReady.delete(contents);
      activeWorkspaces.delete(contents);
    }
  });
  contents.on("did-finish-load", () => {
    if (!isAppOrigin(contents.getURL())) return;
    sendToWeb(contents, {
      type: "native:ready",
      shell: "desktop",
      version: app.getVersion(),
      capabilities: DESKTOP_CAPABILITIES,
    });
  });
}
