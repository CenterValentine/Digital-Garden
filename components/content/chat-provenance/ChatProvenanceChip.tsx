"use client";

import { useCallback, useState, type CSSProperties, type ReactNode } from "react";
import { useAnchoredMenu } from "@/lib/core/use-anchored-menu";
import { cn } from "@/lib/core/utils";
import type { ChipView } from "@/lib/domain/chat-provenance/view-pure";
import { revealContextSubTab } from "@/state/context-rail-store";
import { useChatProvenanceStore } from "@/state/chat-provenance-store";
import { ChatGlyph, ChatMark, GLYPH } from "./ChatMark";
import { ChatProvenanceMenuBody } from "./ChatProvenanceMenu";
import { ChatProvenancePanel } from "./ChatProvenancePanel";
import { activateChatApp, canActivateChatApp } from "./activateChatApp";
import { openChatLink } from "./openChatLink";
import { useChatProvenance } from "./useChatProvenance";
import { useOpenChatDetails } from "./useOpenChatDetails";

const MENU_WIDTH = 220;
const MENU_MAX_HEIGHT = 240;

interface ChipProps {
  contentId: string;
  view: ChipView;
}

/**
 * The chip itself (CHAT-PROVENANCE-PLAN D30, D32): a rounded pill with up to four
 * segments.
 *
 *   link     [ mark  Back to Codex thread ↗ ] [ ⌄ ]       main segment opens the thread
 *   written  [ mark  Written by Claude · Dec 17, 2:14 pm ] [ Switch to Claude ↗ ] [ ⌄ ]
 *            main segment opens the menu; "Switch" (desktop app only) brings the app forward
 *   open     [ mark  Last used in ChatGPT ↗ ] [ +2 ] [ ⌄ ]  no chat wrote it: the last one that had
 *            it open, drawn without a fill
 *
 * "+2" is there whenever the item has been in other chats, and lists them in Links.
 *
 * How much of the words show is decided by CSS container queries on the slot
 * (see chat-provenance.css), so each split pane chooses for itself and nothing
 * here measures a width. The accessible name is set once, in full, and never
 * shortens whatever the eye is shown.
 */
function ChatProvenanceChip({ contentId, view }: ChipProps) {
  const { open, toggle, close, triggerRef, menuRef, menuStyle } = useAnchoredMenu<HTMLDivElement>({
    width: MENU_WIDTH,
    maxHeight: MENU_MAX_HEIGHT,
  });
  const clear = useChatProvenanceStore((state) => state.clear);
  const openDetails = useOpenChatDetails(contentId);

  const onMain = (): void => {
    if (view.url) {
      close();
      openChatLink(view.url);
    } else {
      toggle();
    }
  };

  return (
    <>
      <div ref={triggerRef} role="group" aria-label={view.accessibleName} className="dg-chat-chip" data-role={view.role}>
        <button type="button" className="dg-chat-seg dg-chat-seg-main" onClick={onMain} title={view.accessibleName}>
          <ChatMark brand={view.brand} />
          {view.url ? (
            <>
              <span className="dg-chat-t-full">{view.label}</span>
              <span className="dg-chat-t-mid">
                {view.name} {view.noun}
              </span>
              <ChatGlyph path={GLYPH.up} size={12} />
            </>
          ) : (
            <>
              <span className="dg-chat-t-prefix">{view.prefix}&nbsp;</span>
              <b className="dg-chat-t-name">{view.name}</b>
              {view.when.short && <span className="dg-chat-t-meta">&nbsp;· {view.when.short}</span>}
            </>
          )}
        </button>
        {!view.url && canActivateChatApp(view.vendor) && (
          <button
            type="button"
            className="dg-chat-seg dg-chat-seg-act"
            onClick={() => activateChatApp(view.vendor)}
            title={`Switch to ${view.name}`}
            aria-label={`Switch to ${view.name}`}
          >
            <span className="dg-chat-t-act">Switch to {view.name}</span>
            <ChatGlyph path={GLYPH.up} size={12} />
          </button>
        )}
        {view.others > 0 && (
          <button
            type="button"
            className="dg-chat-seg dg-chat-seg-others"
            onClick={() => {
              close();
              revealContextSubTab(contentId, "links");
            }}
            title="Show every chat in Links"
            aria-label={`${view.others} more ${view.others === 1 ? "chat" : "chats"}, show in Links`}
          >
            +{view.others}
          </button>
        )}
        <button
          type="button"
          className="dg-chat-seg dg-chat-seg-more"
          onClick={toggle}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Chat link options"
        >
          <ChatGlyph path={GLYPH.chevronDown} size={12} />
        </button>
      </div>
      {open && (
        <ChatProvenancePanel menuRef={menuRef} menuStyle={menuStyle} brand={view.brand}>
          <ChatProvenanceMenuBody
            contentId={contentId}
            view={view}
            variant="menu"
            onDetails={openDetails}
            onClear={() => void clear(contentId, view.id)}
            onDone={close}
          />
        </ChatProvenancePanel>
      )}
    </>
  );
}

interface SlotProps {
  /** The note this row belongs to. Anything that is not a saved item's id shows no chip. */
  contentId: string | null | undefined;
  className?: string;
  /** The breadcrumb. The chip is laid over its right end. */
  children: ReactNode;
}

/**
 * The breadcrumb row, with the chip laid over its right end (D30).
 *
 * The chip is out of flow, so the row's height never changes and a late answer
 * (the chip's data comes from its own endpoint, a moment after the note) only
 * fades in. The path fades out beneath it using a mask whose edge is the chip's
 * MEASURED width, so a longer time string or another locale cannot leave a seam.
 *
 * With nothing to show, this is a plain wrapper around the breadcrumb.
 */
export function ChatProvenanceSlot({ contentId, className, children }: SlotProps) {
  const { view } = useChatProvenance(contentId);
  const [chipWidth, setChipWidth] = useState(0);

  // Measured in the ref callback, not an effect: the observer starts when the
  // chip mounts and its cleanup runs when the chip goes away.
  const observe = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    const read = (): void => setChipWidth(Math.ceil(element.getBoundingClientRect().width));
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className={cn("dg-chat-slot", className)}
      data-chip={view ? view.state : undefined}
      style={view ? ({ "--dg-chat-chipw": `${chipWidth}px` } as CSSProperties) : undefined}
    >
      {children}
      {view && contentId && (
        <div ref={observe} className={`dg-chat-chipwrap dg-chat-v-${view.brand}`}>
          <ChatProvenanceChip contentId={contentId} view={view} />
        </div>
      )}
    </div>
  );
}
