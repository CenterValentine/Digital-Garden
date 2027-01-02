/**
 * SidebarChatTabs — Session 4a.
 *
 * Tab strip at the top of the right-sidebar chat panel. Each tab is a
 * conversation associated with the currently-open content. The "+"
 * button opens the conversation picker. The "✨ New" button creates a
 * new conversation with a snapshot association to the open content.
 *
 * Tab source indicator (subtle):
 *   snapshot/manual → no glyph
 *   auto            → `↪` (this conversation was auto-bound here)
 *
 * Right-click on a tab opens the action menu (pin/unpin/delete).
 * For Session 4a we ship a simpler explicit-button row instead — the
 * full context menu lands in 4b once the cache store is in place.
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Sparkles, X, Pin } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { toast } from "sonner";
import { getProviderTheme } from "@/lib/design/system/ai-providers";
import { useResolvedTheme } from "@/lib/features/theme/useResolvedTheme";
import { useChatUnreadStore, useIsChatUnread } from "@/state/chat-unread-store";

export interface SidebarTabEntry {
  conversationId: string;
  title: string | null;
  /** Source of the association binding this conversation to the current panel. */
  source: "snapshot" | "manual" | "auto";
  /**
   * Active provider id for the conversation (drives tab color).
   * Resolved on activation as: session override (if this tab is the
   * active one) → `lastProviderId` (the chat's last stamp) → settings
   * default → "anthropic".
   */
  providerId?: string | null;
  /** Last *stamped* provider id from this conversation's history. */
  lastProviderId?: string | null;
  /** Last *stamped* model id from this conversation's history. */
  lastModelId?: string | null;
}

interface SidebarChatTabsProps {
  tabs: SidebarTabEntry[];
  activeConversationId: string | null;
  onActivate: (conversationId: string) => void;
  onNew: () => void;
  onPick: () => void;
  onUnpin?: (conversationId: string) => void;
  /**
   * Rename a conversation. Called when the user double-clicks a tab,
   * edits the title, and confirms (Enter / blur). Parent issues the
   * PATCH and refreshes the tab list.
   */
  onRename?: (conversationId: string, newTitle: string) => Promise<void> | void;
  /** Max visible tabs before overflow menu (defaults to 5). */
  maxVisible?: number;
}

export function SidebarChatTabs({
  tabs,
  activeConversationId,
  onActivate,
  onNew,
  onPick,
  onUnpin,
  onRename,
  maxVisible = 5,
}: SidebarChatTabsProps) {
  const visible = tabs.slice(0, maxVisible);
  const overflow = tabs.slice(maxVisible);
  const [overflowOpen, setOverflowOpen] = useState(false);
  // A reply waiting in a tab the strip has folded away must still show.
  const unreadByConversation = useChatUnreadStore((s) => s.unread);
  const overflowHasUnread = overflow.some((t) => unreadByConversation[t.conversationId]);

  // A11y: arrow-key nav across the visible tab strip. Left/Right move
  // focus *and* activate (chat tabs are inexpensive to switch into);
  // Home/End jump to the ends. The strip itself carries role="tablist"
  // so screen readers announce position ("tab 3 of 5"). Per WAI-ARIA's
  // tab pattern, only the active tab is in the tab order — others are
  // tabIndex=-1 and focusable only via the arrow keys.
  const handleStripKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (visible.length === 0) return;
    const activeIdx = visible.findIndex((t) => t.conversationId === activeConversationId);
    const move = (next: number) => {
      const wrapped = ((next % visible.length) + visible.length) % visible.length;
      onActivate(visible[wrapped].conversationId);
    };
    if (e.key === "ArrowRight") {
      e.preventDefault();
      move(activeIdx === -1 ? 0 : activeIdx + 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      move(activeIdx === -1 ? visible.length - 1 : activeIdx - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      move(0);
    } else if (e.key === "End") {
      e.preventDefault();
      move(visible.length - 1);
    }
  };

  return (
    <div className="dg-sidebar-chat-tabs flex shrink-0 items-end border-b border-[color:var(--border-secondary)] px-2 pt-1.5 gap-2">
      {/* Scrollable tab list — fills available width, scrolls horizontally
          on overflow. min-w-0 is critical to let flex-1 actually shrink
          past content width and trigger the inner overflow. y-axis is
          locked so accidental vertical overflow can't draw a track; the
          x-axis scrollbar is hidden cross-browser so the strip blends
          into the painted surface beneath it. Users still scroll via
          wheel/trackpad gestures. */}
      <div
        className="scrollbar-hide flex items-end gap-px flex-1 min-w-0 overflow-x-auto overflow-y-hidden"
        role="tablist"
        aria-label="Conversations"
        onKeyDown={handleStripKeyDown}
      >
        {visible.map((t) => (
          <TabButton
            key={t.conversationId}
            tab={t}
            active={t.conversationId === activeConversationId}
            onActivate={() => onActivate(t.conversationId)}
            onUnpin={onUnpin}
            onRename={onRename}
          />
        ))}

        {overflow.length > 0 && (
          <div className="relative shrink-0">
            <button
              onClick={() => setOverflowOpen((v) => !v)}
              className="rounded-full px-2 py-1 text-[11px] text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-black/[0.06] dark:hover:bg-white/10 transition-colors"
              title={`${overflow.length} more${overflowHasUnread ? " — has an unread reply" : ""}`}
            >
              …
              {overflowHasUnread && (
                <span
                  aria-hidden
                  className="ml-0.5 inline-block h-1.5 w-1.5 rounded-full bg-gold-primary align-middle"
                />
              )}
            </button>
            {overflowOpen && (
              <div className="absolute top-full right-0 mt-1 min-w-[180px] rounded-lg border border-black/10 dark:border-white/10 bg-white dark:bg-[#1a1a1a] shadow-xl z-50 overflow-hidden">
                {overflow.map((t) => (
                  <button
                    key={t.conversationId}
                    onClick={() => {
                      onActivate(t.conversationId);
                      setOverflowOpen(false);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors",
                      t.conversationId === activeConversationId
                        ? "bg-black/[0.06] text-gray-900 dark:bg-white/10 dark:text-white"
                        : "text-gray-600 dark:text-gray-400 hover:bg-black/[0.04] dark:hover:bg-white/5 hover:text-gray-800 dark:hover:text-gray-200",
                    )}
                  >
                    <span className="truncate">
                      {tabLabel(t)} {t.source === "auto" && "↪"}
                    </span>
                    <UnreadDot conversationId={t.conversationId} />
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Single + affordance — opens a small menu with New / Pin.
          Frozen via shrink-0 so it's never compressed off-screen when
          the tab list overflows. Replaces the previous two-button row
          for a less crowded action area. */}
      <div className="pb-1 shrink-0">
        <AddMenu onNew={onNew} onPick={onPick} />
      </div>
    </div>
  );
}

/**
 * Compact dropdown anchored to the `+` button. Two actions:
 *   - "New chat" (Sparkles icon) creates a fresh conversation.
 *   - "Pin existing chat" (Pin icon) opens the conversation picker.
 *
 * Closes on outside click or Escape. Menu is positioned below the
 * trigger and right-aligned so it doesn't clip on narrow sidebars.
 */
function AddMenu({ onNew, onPick }: { onNew: () => void; onPick: () => void }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title="Add chat"
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(
          "rounded-md p-1.5 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-black/[0.06] dark:hover:bg-white/10 transition-colors",
          open && "bg-black/[0.06] text-gray-700 dark:bg-white/10 dark:text-gray-200",
        )}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute top-full right-0 mt-1 min-w-[160px] rounded-lg border border-black/10 dark:border-white/10 bg-white dark:bg-[#1a1a1a] shadow-xl z-50 overflow-hidden py-1"
        >
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onNew();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 hover:text-emerald-700 dark:hover:text-emerald-300 transition-colors"
          >
            <Sparkles className="h-3.5 w-3.5" />
            New chat
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onPick();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-gray-500 dark:text-gray-400 hover:bg-black/[0.04] dark:hover:bg-white/5 hover:text-gray-800 dark:hover:text-gray-200 transition-colors"
          >
            <Pin className="h-3.5 w-3.5" />
            Pin existing chat
          </button>
        </div>
      )}
    </div>
  );
}

function TabButton({
  tab,
  active,
  onActivate,
  onUnpin,
  onRename,
}: {
  tab: SidebarTabEntry;
  active: boolean;
  onActivate: () => void;
  onUnpin?: (conversationId: string) => void;
  onRename?: (conversationId: string, newTitle: string) => Promise<void> | void;
}) {
  const theme = getProviderTheme(tab.providerId, useResolvedTheme());
  const label = tabLabel(tab);
  const unread = useIsChatUnread(tab.conversationId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  const inputRef = useRef<HTMLInputElement>(null);

  const beginEdit = useCallback(() => {
    if (!onRename) return;
    setDraft(label);
    setEditing(true);
    // Focus + select-all after render
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 0);
  }, [label, onRename]);

  const commitEdit = useCallback(() => {
    if (!onRename) return;
    const next = draft.trim();
    setEditing(false);
    if (next.length === 0 || next === label) return;
    void onRename(tab.conversationId, next);
  }, [draft, label, onRename, tab.conversationId]);

  const cancelEdit = useCallback(() => {
    setDraft(label);
    setEditing(false);
  }, [label]);

  // Browser-tab styling. Double-click swaps the label for an inline
  // text input; Enter/blur commits, Escape cancels.
  return (
    <div
      role="tab"
      aria-selected={active}
      tabIndex={active ? 0 : -1}
      aria-label={`Conversation: ${label}${active ? " (active)" : ""}${unread ? " (unread reply)" : ""}`}
      className={cn(
        "dg-chat-tab group/tab relative inline-flex items-center gap-1 px-2.5 py-1.5",
        "rounded-t-md border border-b-0 text-[11px] transition-colors max-w-[180px] shrink-0",
        // Visible keyboard-focus ring for SR/keyboard users.
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60",
        active
          ? "z-10"
          : "border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.04]",
        editing ? "cursor-text" : "cursor-pointer",
      )}
      style={
        active
          ? {
              // Transparent — the gradient lives on the MultiConversationSidebar
              // wrapper that contains both the tab strip and the chat area, so
              // the active tab just shows the continuous painted surface
              // through itself. Border + brand-tinted text mark it as active.
              background: "transparent",
              borderColor: theme.brandColor + "55",
              color: theme.brandColor,
              marginBottom: "-1px",
              paddingBottom: "calc(0.375rem + 1px)",
            }
          : undefined
      }
      onClick={editing ? undefined : onActivate}
      onDoubleClick={beginEdit}
      title={editing ? "Rename — Enter to save, Esc to cancel" : label}
    >
      {editing ? (
        <input
          ref={inputRef}
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitEdit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              cancelEdit();
            }
          }}
          onBlur={commitEdit}
          onClick={(e) => e.stopPropagation()}
          // Auto-size to text so the input matches the view-mode label
          // footprint. Capped by the same max-w as the static label.
          // No visible border — the input feels like the label became
          // editable in place.
          size={Math.max(1, draft.length)}
          className="bg-transparent border-0 outline-none p-0 m-0 truncate max-w-[130px]"
          style={{ width: `${Math.max(1, draft.length)}ch` }}
        />
      ) : (
        <>
          <span className="truncate min-w-0 max-w-[130px] pointer-events-none">
            {label}
            {tab.source === "auto" && (
              <span className="ml-0.5 opacity-70">↪</span>
            )}
          </span>
          <UnreadDot conversationId={tab.conversationId} />
          {onUnpin && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                onUnpin(tab.conversationId);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  onUnpin(tab.conversationId);
                }
              }}
              className="opacity-0 group-hover/tab:opacity-100 text-gray-500 hover:text-red-400 transition-opacity"
              title="Unpin from this content"
            >
              <X className="h-3 w-3" />
            </span>
          )}
        </>
      )}
    </div>
  );
}

/**
 * A mark for a chat the user left with a reply still arriving. It clears the
 * moment the chat is viewed (ChatPanel binds it), so it never sits on the tab
 * being read.
 */
function UnreadDot({ conversationId }: { conversationId: string }) {
  const unread = useIsChatUnread(conversationId);
  if (!unread) return null;
  return (
    <span
      role="img"
      aria-label="Unread reply"
      className="h-1.5 w-1.5 shrink-0 rounded-full bg-gold-primary"
    />
  );
}

function tabLabel(t: SidebarTabEntry): string {
  if (t.title && t.title.trim().length > 0) return t.title;
  return "Untitled";
}

// ─── Helper hooks consumed by the wrapper ──────────────────────────────

/** Pin a conversation to a content node via the manual association endpoint. */
export async function pinConversationToContent(
  conversationId: string,
  contentNodeId: string,
): Promise<boolean> {
  try {
    const res = await fetch(
      `/api/conversations/${encodeURIComponent(conversationId)}/associations`,
      {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contentNodeId }),
      },
    );
    if (!res.ok) throw new Error("Pin failed");
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Pin failed");
    return false;
  }
}

/** Remove the association between a conversation and a content node. */
export async function unpinConversationFromContent(
  conversationId: string,
  contentNodeId: string,
): Promise<boolean> {
  try {
    const res = await fetch(
      `/api/conversations/${encodeURIComponent(conversationId)}/associations/${encodeURIComponent(contentNodeId)}`,
      { method: "DELETE", credentials: "include" },
    );
    if (!res.ok) throw new Error("Unpin failed");
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Unpin failed");
    return false;
  }
}

/** Lookup conversations associated with the given content node set. */
export async function fetchTabsForContent(
  contentNodeIds: string[],
): Promise<
  Array<{
    conversationId: string;
    title: string | null;
    updatedAt: string;
    sources: Record<string, "snapshot" | "manual" | "auto">;
    /** Last stamped provider id, preloaded so the sidebar can style the
     *  active tab + surface gradient before the chat history loads. */
    lastProviderId: string | null;
    /** Last stamped model id (paired with `lastProviderId`). */
    lastModelId: string | null;
  }>
> {
  if (contentNodeIds.length === 0) return [];
  const url = `/api/conversations/by-content?ids=${encodeURIComponent(contentNodeIds.join(","))}`;
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) return [];
  const body = await res.json();
  const items = body?.data?.items ?? [];
  return items.map((it: {
    conversationId: string;
    title: string | null;
    updatedAt: string;
    lastProviderId?: string | null;
    lastModelId?: string | null;
    associations: Array<{ contentNodeId: string; source: "snapshot" | "manual" | "auto" }>;
  }) => ({
    conversationId: it.conversationId,
    title: it.title,
    updatedAt: it.updatedAt,
    sources: Object.fromEntries(it.associations.map((a) => [a.contentNodeId, a.source])),
    lastProviderId: it.lastProviderId ?? null,
    lastModelId: it.lastModelId ?? null,
  }));
}

