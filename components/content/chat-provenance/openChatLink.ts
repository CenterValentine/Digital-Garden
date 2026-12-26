import { classifyChatUrl } from "@/lib/domain/chat-provenance/chat-url-pure";
import { nativeShellHas, postToNativeShell } from "@/lib/native-shell/client";

/**
 * Take the person back to a chat. The address is re-checked here (it never
 * reaches this function unchecked, but the cost of asking twice is nothing and a
 * wrong open is not).
 *
 *  - Desktop app: handed to the shell, which validates it again before the OS
 *    opens it (`web:open-chat-link`; the shell otherwise refuses custom schemes).
 *  - Browser, a web address: a new tab.
 *  - Browser, an app address (`codex://…`): the browser's own "open this app?"
 *    prompt, once. The page stays where it is.
 */
export function openChatLink(url: string): void {
  const info = classifyChatUrl(url);
  if (!info) return;
  if (nativeShellHas("open-chat-link") && postToNativeShell({ type: "web:open-chat-link", url: info.href })) return;
  if (info.kind === "web") window.open(info.href, "_blank", "noopener,noreferrer");
  else window.location.assign(info.href);
}
