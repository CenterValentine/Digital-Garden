import type { ChatVendor } from "@/lib/domain/chat-provenance/identity-pure";
import { nativeShellHas, postToNativeShell } from "@/lib/native-shell/client";

/** The apps the desktop shell knows how to bring forward. Its own table (desktop/src/shared/chat-app.ts) decides what each name launches. */
const ACTIVATABLE = new Set<ChatVendor>(["claude", "chatgpt", "codex"]);

/**
 * "Switch to <app>" exists only in the desktop app, for an app it can name. A
 * browser tab cannot activate another app without opening a URL scheme, and a
 * scheme link would navigate inside the app (CHAT-PROVENANCE-PLAN D27), so there
 * the action is simply absent rather than approximate.
 */
export function canActivateChatApp(vendor: ChatVendor): boolean {
  return ACTIVATABLE.has(vendor) && nativeShellHas("activate-chat-app");
}

/**
 * Bring the chat app to the front and change nothing inside it: the person
 * lands wherever they left off, which is usually the chat that wrote the note.
 * Only the vendor name goes to the shell.
 */
export function activateChatApp(vendor: ChatVendor): void {
  if (vendor !== "claude" && vendor !== "chatgpt" && vendor !== "codex") return;
  if (!canActivateChatApp(vendor)) return;
  postToNativeShell({ type: "web:activate-chat-app", vendor });
}
