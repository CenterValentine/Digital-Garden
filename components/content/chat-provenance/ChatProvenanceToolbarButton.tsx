"use client";

import { useAnchoredMenu } from "@/lib/core/use-anchored-menu";
import { useChatProvenanceStore } from "@/state/chat-provenance-store";
import { ChatMark } from "./ChatMark";
import { ChatProvenanceMenuBody } from "./ChatProvenanceMenu";
import { ChatProvenancePanel } from "./ChatProvenancePanel";
import { useChatProvenance } from "./useChatProvenance";
import { useOpenChatDetails } from "./useOpenChatDetails";

const POPOVER_WIDTH = 272;
const POPOVER_MAX_HEIGHT = 260;

/**
 * The toolbar's mark (CHAT-PROVENANCE-PLAN D31): the chip's smaller sibling, for
 * the person who reaches for the toolbar. It shows only when the open note has a
 * stored chat link and the admin switch is on; otherwise it renders nothing and
 * the toolbar is exactly what it was.
 *
 * It opens a small card with the same actions as the chip's menu, built by the
 * same component, so the two cannot disagree about what they offer.
 */
export function ChatProvenanceToolbarButton({ contentId }: { contentId: string | null | undefined }) {
  const { view } = useChatProvenance(contentId);
  const { open, toggle, close, triggerRef, menuRef, menuStyle } = useAnchoredMenu<HTMLButtonElement>({
    width: POPOVER_WIDTH,
    maxHeight: POPOVER_MAX_HEIGHT,
  });
  const clear = useChatProvenanceStore((state) => state.clear);
  const openDetails = useOpenChatDetails(contentId);

  if (!view || !contentId) return null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`dg-chat-tbmark dg-chat-v-${view.vendor}`}
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Chat details"
        title={view.accessibleName}
      >
        <ChatMark vendor={view.vendor} glyph={13} />
      </button>
      {open && (
        <ChatProvenancePanel menuRef={menuRef} menuStyle={menuStyle} vendor={view.vendor}>
          <ChatProvenanceMenuBody
            contentId={contentId}
            view={view}
            variant="popover"
            onDetails={openDetails}
            onClear={() => void clear(contentId, view.id)}
            onDone={close}
          />
        </ChatProvenancePanel>
      )}
    </>
  );
}
