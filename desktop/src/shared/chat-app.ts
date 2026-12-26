/**
 * Which chat apps the shell may bring to the front (CHAT-PROVENANCE-PLAN D27,
 * "Switch to <app>").
 *
 * The page names a VENDOR, never an application, a path or a bundle id. The
 * table below is this package's own, so a page that has been tampered with can
 * ask only for one of three well-known apps, and what is launched is fixed here,
 * not taken from the message. Several ids may be listed for one vendor because
 * the same product has shipped under more than one bundle id; the shell tries
 * them in order and stops at the first that opens.
 *
 * The web build keeps its own list of vendor names
 * (components/content/chat-provenance/activateChatApp.ts); `pnpm
 * chat-provenance:check` pins both and the ids below.
 */

export type ChatAppVendor = "claude" | "chatgpt" | "codex";

export const CHAT_APP_VENDORS: readonly ChatAppVendor[] = ["claude", "chatgpt", "codex"];

export const CHAT_APP_BUNDLE_IDS: Readonly<Record<ChatAppVendor, readonly string[]>> = {
  claude: ["com.anthropic.claudefordesktop"],
  // The current ChatGPT app is the Codex app (one bundle id, two names); the
  // standalone ChatGPT app that came before it used com.openai.chat.
  chatgpt: ["com.openai.codex", "com.openai.chat"],
  codex: ["com.openai.codex"],
};

export function isChatAppVendor(value: unknown): value is ChatAppVendor {
  return typeof value === "string" && (CHAT_APP_VENDORS as readonly string[]).includes(value);
}
