/**
 * Typed message contract between the web app (renderer) and the desktop shell.
 *
 * Mirrors the mobile contract (mobile/src/bridge/messages.ts) and its web-side
 * copy (lib/mobile-bridge/client.ts). M1 generalizes the web side into
 * lib/native-shell/ and adds a `native-shell:contract:check` gate so the copies
 * cannot drift (DESKTOP-APP-PLAN D4).
 *
 *   web:*    — renderer → main, via window.dgNative.postMessage (preload → ipcRenderer.send)
 *   native:* — main → renderer, via webContents.send → window.dgNative.onMessage
 */

import { isChatAppVendor, type ChatAppVendor } from "./chat-app";

export const IPC_CHANNELS = {
  webToNative: "dg:web-to-native",
  nativeToWeb: "dg:native-to-web",
} as const;

/**
 * What this shell can do. The web app branches on capabilities, never on
 * "am I desktop?" (D4), so a capability added to mobile later lights up there
 * with no web-side change.
 */
export type NativeCapability =
  | "open-external-url"
  | "window-title"
  | "browser-sign-in"
  | "quick-capture"
  | "screen-clip"
  | "open-content"
  | "open-chat-link"
  | "activate-chat-app";

export const DESKTOP_CAPABILITIES: readonly NativeCapability[] = [
  "open-external-url",
  "window-title",
  // "Link this Mac": sign in through the default browser (main/auth-handoff.ts).
  "browser-sign-in",
  // Global-hotkey capture window (main/capture.ts → /desktop/capture).
  "quick-capture",
  // macOS region screenshot into the capture window (main/capture.ts clipScreen).
  "screen-clip",
  // Deep links open in the page without a reload (main/deep-links.ts, MCP-APPS-PLAN §1.2).
  "open-content",
  // Take the person back to the AI chat that wrote a note: the one custom-scheme
  // address the shell hands to the OS, validated in main/bridge.ts (chat-link.ts).
  "open-chat-link",
  // Bring a chat app (Claude, ChatGPT, Codex) to the front, sending it nothing (main/chat-app.ts).
  "activate-chat-app",
];

// Keep in sync with lib/native-shell/client.ts (WebToNativeMessage).
export type WebToNativeMessage =
  | { type: "web:open-external-url"; url: string }
  /** Open a private AI-chat address (`codex://threads/…`); the shell re-checks it against its own allowlist. */
  | { type: "web:open-chat-link"; url: string }
  /** Bring a chat app to the front. Only the vendor name crosses; the shell owns which app that means. */
  | { type: "web:activate-chat-app"; vendor: ChatAppVendor }
  | { type: "web:set-title"; title: string }
  | { type: "web:start-browser-sign-in" }
  | { type: "web:capture-close"; result: "saved" | "cancelled" }
  | { type: "web:capture-clip" }
  | { type: "web:capture-resize"; height: number }
  /**
   * The workspace page is (or stops being) ready to open content in place. Until
   * a page says ready, a deep link reloads the window instead (the listener may
   * not have mounted yet, and a message sent before it would be lost).
   */
  | { type: "web:open-content-ready"; ready: boolean }
  /**
   * Which workspace (or workbench) this window is showing, so a deep link for a
   * workspace some window already shows opens there instead of in another window
   * (main/deep-links.ts routeOpen). `null` when the page stops listening.
   */
  | { type: "web:active-workspace"; workspace: { id: string; isMain: boolean } | null };

export type NativeToWebMessage =
  | {
      type: "native:ready";
      shell: "desktop";
      version: string;
      capabilities: readonly NativeCapability[];
    }
  | { type: "native:connectivity"; online: boolean }
  /** The capture window was shown again (it's kept warm between uses). */
  | { type: "native:capture-shown" }
  /** A screen clip for the capture (image data URL, already size-capped). */
  | { type: "native:capture-clip"; dataUrl: string }
  /**
   * Open this item in the workspace; the page applies the user's placement
   * preference. `workspace` (`main` or an id) is the workspace the link named: a
   * window routed here already shows it, and a page that has since moved sends the
   * item to it instead of dropping it into the wrong one.
   */
  | { type: "native:open-content"; contentId: string; workspace?: string };

/**
 * Validate an IPC payload from the renderer. The page is remote content, so
 * nothing about the shape is trusted: unknown or malformed messages return
 * null and are dropped. Stricter than the mobile parser: field types are checked
 * too, not just the discriminant.
 */
export function parseWebToNativeMessage(data: unknown): WebToNativeMessage | null {
  if (typeof data !== "object" || data === null) return null;
  const record = data as Record<string, unknown>;

  switch (record.type) {
    case "web:open-external-url":
      return typeof record.url === "string"
        ? { type: "web:open-external-url", url: record.url }
        : null;
    case "web:open-chat-link":
      return typeof record.url === "string" ? { type: "web:open-chat-link", url: record.url } : null;
    case "web:activate-chat-app":
      return isChatAppVendor(record.vendor) ? { type: "web:activate-chat-app", vendor: record.vendor } : null;
    case "web:set-title":
      return typeof record.title === "string"
        ? { type: "web:set-title", title: record.title.slice(0, 200) }
        : null;
    case "web:start-browser-sign-in":
      return { type: "web:start-browser-sign-in" };
    case "web:capture-close":
      return record.result === "saved" || record.result === "cancelled"
        ? { type: "web:capture-close", result: record.result }
        : null;
    case "web:capture-clip":
      return { type: "web:capture-clip" };
    case "web:capture-resize":
      return typeof record.height === "number" && Number.isFinite(record.height)
        ? { type: "web:capture-resize", height: record.height }
        : null;
    case "web:open-content-ready":
      return typeof record.ready === "boolean"
        ? { type: "web:open-content-ready", ready: record.ready }
        : null;
    case "web:active-workspace": {
      if (record.workspace === null) return { type: "web:active-workspace", workspace: null };
      const w = record.workspace as Record<string, unknown> | undefined;
      return w && typeof w === "object" && typeof w.id === "string" && w.id.length > 0 && w.id.length <= 64 && typeof w.isMain === "boolean"
        ? { type: "web:active-workspace", workspace: { id: w.id, isMain: w.isMain } }
        : null;
    }
    default:
      return null;
  }
}
