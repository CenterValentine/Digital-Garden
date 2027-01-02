"use client";

import { useChatProvenanceStore } from "@/state/chat-provenance-store";
import { ChatGlyph, ChatMark, GLYPH } from "./ChatMark";
import { openChatLink } from "./openChatLink";
import { useChatProvenance } from "./useChatProvenance";

/**
 * "Written by": the Details view, a sub-tab of the right sidebar's Context tab
 * (CHAT-PROVENANCE-PLAN, "Where it shows"). Supporting views for the open
 * content live in the right sidebar, never in a panel of the chip's own.
 *
 * One card per chat that wrote, started or was linked to this note (the server
 * keeps the latest three). Chats that only had it open are in Links. Each says which app, where "Open" would go, which connection wrote,
 * and when, with the two actions: open it, or clear the link.
 *
 * The words are plain on purpose. "Connection" is the token's display name, a
 * label for which sign-in wrote the note, never an identifier.
 */
export function ChatProvenanceDetails({ contentId }: { contentId: string }) {
  const { details } = useChatProvenance(contentId);
  const clear = useChatProvenanceStore((state) => state.clear);

  if (details.length === 0) {
    return (
      <div className="dg-chat-details">
        <p className="dg-chat-note">No chat has written this note. Chats that had it open are in Links.</p>
      </div>
    );
  }

  return (
    <div className="dg-chat-details">
      {details.map((row) => (
        <section key={row.id} className={`dg-chat-card dg-chat-v-${row.brand}`} aria-label={`${row.name} ${row.noun.toLowerCase()}`}>
          <h4>
            <ChatMark brand={row.brand} />
            {row.name} {row.noun.toLowerCase()}
          </h4>
          <dl>
            {row.opensIn && (
              <>
                <dt>Opens in</dt>
                <dd>{row.opensIn}</dd>
              </>
            )}
            {row.connection && (
              <>
                <dt>Connection</dt>
                <dd>{row.connection}</dd>
              </>
            )}
            {row.first.short && (
              <>
                <dt>{row.firstLabel}</dt>
                <dd>{row.first.short}</dd>
              </>
            )}
            {row.last.short && row.last.short !== row.first.short && (
              <>
                <dt>Last written</dt>
                <dd>{row.last.short}</dd>
              </>
            )}
          </dl>
          <div className="dg-chat-acts">
            {row.url && (
              <button type="button" className="dg-chat-btn dg-chat-btn-primary" onClick={() => row.url && openChatLink(row.url)}>
                <ChatGlyph path={GLYPH.up} />
                Open
              </button>
            )}
            <button type="button" className="dg-chat-btn" onClick={() => void clear(contentId, row.id)}>
              {row.url ? "Clear link" : "Clear"}
            </button>
          </div>
        </section>
      ))}
      <p className="dg-chat-note">Only you can see this. It never appears in shared, published or exported content.</p>
    </div>
  );
}
