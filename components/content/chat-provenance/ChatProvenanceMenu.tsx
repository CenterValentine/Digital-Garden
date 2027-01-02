"use client";

import { useState } from "react";
import type { ChipView } from "@/lib/domain/chat-provenance/view-pure";
import { revealContextSubTab } from "@/state/context-rail-store";
import { activateChatApp, canActivateChatApp } from "./activateChatApp";
import { ChatLinkForm } from "./ChatLinkForm";
import { ChatGlyph, GLYPH } from "./ChatMark";
import { openChatLink } from "./openChatLink";

export type ChatProvenanceMenuVariant = "menu" | "popover";

interface ChatProvenanceMenuBodyProps {
  /** The note these chats wrote: "Link this chat…" saves its address against it. */
  contentId: string;
  view: ChipView;
  /** "menu" is the chip's list; "popover" is the toolbar mark's card. Same actions, same words. */
  variant: ChatProvenanceMenuVariant;
  onDetails: () => void;
  onClear: () => void;
  /** Close the surface this body sits in. */
  onDone: () => void;
}

/**
 * The one menu body the chip and the toolbar mark share (CHAT-PROVENANCE-PLAN
 * D31). Building it once means the two surfaces cannot drift apart, and the leak
 * gate has one component to allowlist instead of two.
 *
 * What is offered follows what is known: "Open in <app>" exists only when the
 * server holds a real, private conversation address. With no address there is
 * no pretend-link, only Details and Clear (D27: an honest "written by" beats a
 * button that lands somewhere it cannot vouch for). With no address, "Link this
 * chat…" is how the owner supplies one: it swaps this body for a small form.
 */
export function ChatProvenanceMenuBody({ contentId, view, variant, onDetails, onClear, onDone }: ChatProvenanceMenuBodyProps) {
  const [linking, setLinking] = useState(false);
  const open = (): void => {
    if (view.url) openChatLink(view.url);
    onDone();
  };
  const details = (): void => {
    onDetails();
    onDone();
  };
  const clear = (): void => {
    onClear();
    onDone();
  };
  const links = (): void => {
    revealContextSubTab(contentId, "links");
    onDone();
  };
  // "Written by" has nothing to say about a chat that only had the item open; Links lists every chat.
  const authored = view.role === "author";
  const offersLinks = !authored || view.others > 0;
  const switchable = !view.url && canActivateChatApp(view.vendor);
  const switchTo = (): void => {
    activateChatApp(view.vendor);
    onDone();
  };
  const clearLabel = view.url ? "Clear link" : "Clear";

  if (linking) {
    return <ChatLinkForm contentId={contentId} vendor={view.vendor} appName={view.name} onDone={onDone} onBack={() => setLinking(false)} />;
  }

  if (variant === "menu") {
    return (
      <div role="menu" aria-label="Chat link options" className="dg-chat-menu">
        {view.url && (
          <button type="button" role="menuitem" onClick={open}>
            <ChatGlyph path={GLYPH.up} />
            Open in {view.name}
          </button>
        )}
        {switchable && (
          <button type="button" role="menuitem" onClick={switchTo}>
            <ChatGlyph path={GLYPH.up} />
            Switch to {view.name}
          </button>
        )}
        {!view.url && (
          <button type="button" role="menuitem" onClick={() => setLinking(true)}>
            <ChatGlyph path={GLYPH.up} />
            Link this chat…
          </button>
        )}
        {authored && (
          <button type="button" role="menuitem" onClick={details}>
            <ChatGlyph path={GLYPH.eye} />
            Details
            <span className="dg-chat-hint">right sidebar</span>
          </button>
        )}
        {offersLinks && (
          <button type="button" role="menuitem" onClick={links}>
            <ChatGlyph path={GLYPH.link} />
            All chats
            <span className="dg-chat-hint">in Links</span>
          </button>
        )}
        <hr />
        <button type="button" role="menuitem" onClick={clear}>
          {clearLabel}
        </button>
      </div>
    );
  }

  const head = !authored || view.prefix === "Started in" ? `${view.prefix} ${view.name}` : view.url ? `Linked to a ${view.name} ${view.noun}` : `Drafted by ${view.name}`;
  const parts = [view.when.short, view.url ? `opens the exact ${view.noun}` : null, view.others > 0 ? `+${view.others} more` : null].filter(
    (part): part is string => Boolean(part),
  );

  return (
    <div role="dialog" aria-label={head} className="dg-chat-pop">
      <h4>{head}</h4>
      <p>{parts.join(" · ")}</p>
      {switchable && (
        <div>
          <button type="button" className="dg-chat-btn dg-chat-btn-primary" onClick={switchTo}>
            <ChatGlyph path={GLYPH.up} />
            Switch to {view.name}
          </button>
        </div>
      )}
      {view.url && (
        <div>
          <button type="button" className="dg-chat-btn dg-chat-btn-primary" onClick={open}>
            <ChatGlyph path={GLYPH.up} />
            Back to {view.name} {view.noun}
          </button>
        </div>
      )}
      <p className="dg-chat-links">
        {!view.url && (
          <>
            <button type="button" onClick={() => setLinking(true)}>
              Link this chat…
            </button>
            {" · "}
          </>
        )}
        {authored && (
          <button type="button" onClick={details}>
            Details
          </button>
        )}
        {authored && offersLinks && " · "}
        {offersLinks && (
          <button type="button" onClick={links}>
            All chats
          </button>
        )}
        {" · "}
        <button type="button" onClick={clear}>
          {clearLabel}
        </button>
      </p>
    </div>
  );
}
