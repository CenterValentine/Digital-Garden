import { execFile } from "node:child_process";
import { CHAT_APP_BUNDLE_IDS, type ChatAppVendor } from "../shared/chat-app";

/**
 * Bring a chat app to the front and send it nothing (CHAT-PROVENANCE-PLAN D27).
 *
 * `open -b <bundle id>` activates the app and passes it no URL, file or other
 * argument, so it lands wherever the person left off, which is most often the
 * chat that wrote the note. That is the honest floor: it claims nothing about
 * WHICH chat. A `claude://` or `codex://` link would navigate inside the app, so
 * this deliberately never builds one.
 *
 * The binary is fixed (`/usr/bin/open`), the arguments are an array (no shell is
 * involved), and the bundle ids come from this package's table keyed by vendor,
 * never from the message. macOS only; elsewhere it does nothing.
 */
export function activateChatApp(vendor: ChatAppVendor): void {
  if (process.platform !== "darwin") return;
  const remaining = [...CHAT_APP_BUNDLE_IDS[vendor]];
  const tryNext = (): void => {
    const bundleId = remaining.shift();
    if (!bundleId) return;
    // An id that is not installed makes `open` exit non-zero: try the next one.
    execFile("/usr/bin/open", ["-b", bundleId], (error) => {
      if (error) tryNext();
    });
  };
  tryNext();
}
