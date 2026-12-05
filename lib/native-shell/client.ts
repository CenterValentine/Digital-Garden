/**
 * Web-side bridge to a native shell — the start of DESKTOP-APP-PLAN D4.
 *
 * The web app asks what the shell CAN DO (`nativeShellHas("browser-sign-in")`),
 * never "am I desktop?", so a capability added to another shell later lights
 * up with no web change.
 *
 * Today this carries the desktop transport only: `window.dgNative`, exposed by
 * desktop/src/preload/index.ts to the app origin's top frame. The mobile
 * transport (lib/mobile-bridge/client.ts) folds in here during the rest of M1,
 * with the `native-shell:contract:check` gate.
 *
 * Keep the message union in sync with desktop/src/shared/messages.ts
 * (`WebToNativeMessage`). It's duplicated because desktop/ is an isolated
 * package outside the web build.
 */

export type WebToNativeMessage =
  | { type: "web:open-external-url"; url: string }
  | { type: "web:set-title"; title: string }
  | { type: "web:start-browser-sign-in" };

interface DesktopBridge {
  shell: "desktop";
  capabilities: readonly string[];
  postMessage: (message: unknown) => void;
  onMessage: (listener: (message: unknown) => void) => () => void;
}

function desktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  const candidate = (window as Window & { dgNative?: Partial<DesktopBridge> }).dgNative;
  if (
    !candidate ||
    candidate.shell !== "desktop" ||
    !Array.isArray(candidate.capabilities) ||
    typeof candidate.postMessage !== "function"
  ) {
    return null;
  }
  return candidate as DesktopBridge;
}

/**
 * True when the page runs inside a native shell that offers `capability`.
 * Read it in an effect, not during render: the server render has no shell, so
 * reading it during render would mismatch on hydration.
 */
export function nativeShellHas(capability: string): boolean {
  return desktopBridge()?.capabilities.includes(capability) ?? false;
}

/** Send a message to the shell. False when there is no shell (fall back to web behavior). */
export function postToNativeShell(message: WebToNativeMessage): boolean {
  const bridge = desktopBridge();
  if (!bridge) return false;
  bridge.postMessage(message);
  return true;
}
