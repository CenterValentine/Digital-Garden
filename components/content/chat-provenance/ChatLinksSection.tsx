"use client";

import { useMemo } from "react";
import { linkedChatsOf } from "@/lib/domain/chat-provenance/view-pure";
import { useChatProvenanceStore } from "@/state/chat-provenance-store";
import { ChatGlyph, ChatMark, GLYPH } from "./ChatMark";
import { activateChatApp, canActivateChatApp } from "./activateChatApp";
import { openChatLink } from "./openChatLink";
import { useChatProvenance } from "./useChatProvenance";

/**
 * "Chats" in the Links view: every chat this item has been in, newest first,
 * beside its note backlinks. The rows come from the owner-only endpoint through
 * the same hook as the chip, never from the links API, which the content API owns
 * (`chat-provenance:check`). Renders nothing when there are none.
 *
 * A chat with an address opens from anywhere on its card. Without one the card is
 * a plain record; the desktop app can still bring that chat's app forward.
 */
export function ChatLinksSection({ contentId }: { contentId: string }) {
  const { rows } = useChatProvenance(contentId);
  const clear = useChatProvenanceStore((state) => state.clear);
  const chats = useMemo(() => linkedChatsOf(rows), [rows]);
  if (chats.length === 0) return null;

  return (
    <section className="space-y-3" aria-label="Chats">
      <div className="text-xs font-semibold uppercase tracking-[0.18em] text-ink-muted">Chats</div>
      {chats.map((chat) => {
        const open = chat.url ? () => openChatLink(chat.url ?? "") : canActivateChatApp(chat.vendor) ? () => activateChatApp(chat.vendor) : null;
        const words = (
          <>
            <ChatMark brand={chat.brand} glyph={13} />
            <span className="dg-chat-linkwords">
              <b>{chat.title}</b>
              <span className="dg-chat-linkdid">
                {chat.did}
                {open && <ChatGlyph path={GLYPH.up} size={11} />}
              </span>
              <span>{chat.when.short}</span>
            </span>
          </>
        );
        return (
          <div key={chat.id} className={`dg-chat-linkcard dg-chat-v-${chat.brand}`}>
            {open ? (
              <button
                type="button"
                className="dg-chat-linkmain"
                onClick={open}
                title={chat.url ? `Open this ${chat.title}` : `Switch to ${chat.name}`}
                aria-label={`${chat.url ? `Open this ${chat.title}` : `Switch to ${chat.name}`}. ${chat.did}, ${chat.when.spoken}`}
              >
                {words}
              </button>
            ) : (
              <div className="dg-chat-linkmain">{words}</div>
            )}
            <button type="button" className="dg-chat-linkclear" onClick={() => void clear(contentId, chat.id)} aria-label={`Remove this ${chat.title} from Links`} title="Remove from Links">
              <ChatGlyph path={GLYPH.close} size={12} />
            </button>
          </div>
        );
      })}
      <p className="text-xs text-ink-muted">Only you can see these chats.</p>
    </section>
  );
}
