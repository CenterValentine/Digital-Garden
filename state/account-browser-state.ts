/**
 * What this browser remembers about the signed-in account, forgotten in one
 * call on sign-out and sign-up — so the next account here starts clean
 * instead of inheriting the last one's open note, tab titles and settings.
 *
 * Add any new per-account browser cache here, not at the call sites.
 */

import { forgetWorkspaceBrowserState } from "./content-store";
import { forgetContentIconBrowserState } from "./content-icon-store";
import { forgetCachedSettings } from "./settings-store";
import { forgetLastSection } from "@/extensions/publishing/lib/last-section";
import { forgetChatProvenanceBrowserState } from "./chat-provenance-store";
import { forgetScribeBrowserState } from "./scribe-store";
import { forgetChatUnreadBrowserState } from "./chat-unread-store";

export function forgetAccountBrowserState(): void {
  if (typeof window === "undefined") return;
  forgetWorkspaceBrowserState();
  forgetCachedSettings();
  forgetContentIconBrowserState();
  forgetLastSection();
  forgetChatProvenanceBrowserState();
  forgetScribeBrowserState();
  forgetChatUnreadBrowserState();
}
