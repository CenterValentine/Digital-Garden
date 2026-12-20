"use client";

import { createElement, useEffect, useMemo, useState, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import { useDrop } from "react-dnd";
import { usePathname } from "next/navigation";
import { requestOverlayOpen } from "@/lib/domain/browser-extension/panel-bridge";
import { X } from "lucide-react";
import { useCharterIdsStore } from "@/state/charter-ids-store";
import { toast } from "sonner";
import { getSurfaceStyles } from "@/lib/design/system";
import { calculateMenuPosition } from "@/lib/core/menu-positioning";
import type { AiPresenceView } from "@/lib/domain/mcp/ai-presence-pure";
import {
  getPaneLabel,
  useContentStore,
  type WorkspacePaneId,
} from "@/state/content-store";
import { useWorkspaceStore } from "@/state/workspace-store";
import { useTreeDragStore } from "@/state/tree-drag-store";
import { TAB_DRAG_MIME, useTabDragStore, type DraggingTab } from "@/state/tab-drag-store";
import { useTabSelectionStore } from "@/state/tab-selection-store";
import { resolveTabMenuCapabilities } from "@/lib/extensions/client-registry";
import {
  collectPaneAttachedTabs,
  getEffectiveTabFilters,
  isTabGroupVisible,
  selectActiveTabFilters,
  useWorkspaceTabFilterStore,
} from "@/state/workspace-tab-filter-store";
import { getTabIconGroupKey } from "./tab-icons";
import { TabIcon } from "./TabIcon";
import { PaneTabAddButton } from "./PaneTabAddButton";
import {
  resolveExtensionVirtualContentType,
  resolveExtensionVirtualTitle,
  useExtensionShellTabMenuSections,
} from "@/lib/extensions/client-registry";
import { getCollaborationBrowserSessionId } from "@/lib/domain/collaboration/runtime";
import { registerPollingTask } from "@/lib/core/polling/scheduler";
import { prefetchContent } from "@/lib/domain/content/prefetch";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/client/ui/tooltip";

/** How long the pointer rests on a tab before its full name shows. */
const TAB_TITLE_TOOLTIP_DELAY_MS = 1000;

interface TabPresenceSession {
  sessionId: string;
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  isAnonymous: boolean;
  surfaceCount: number;
  transportState: string;
  firstSeenAt: number;
  lastSeenAt: number;
}

// Transport states that represent an actively-synced collaboration connection.
// Anything else (localOnly, coolingDown, disconnectedButDirty) renders as dormant/grey.
const ACTIVE_TRANSPORT_STATES = new Set(["synced", "connected", "connecting", "promoting"]);

function isActiveTransport(transportState: string | undefined): boolean {
  return ACTIVE_TRANSPORT_STATES.has(transportState ?? "");
}

interface PresenceDisplayGroup {
  key: string;
  displayName: string;
  avatarUrl: string | null;
  isAnonymous: boolean;
  surfaceCount: number;
  sessionCount: number;
  firstSeenAt: number;
  colorSeed: string;
  /** true if at least one session in this group has an active WebSocket to Hocuspocus */
  hasActiveTransport: boolean;
}

interface PresenceSnapshotResponse {
  success: boolean;
  data?: {
    presenceByContentId: Record<string, TabPresenceSession[]>;
    /** An AI working with a note over MCP (MCP-APPS-PLAN §10.1). Its own map: it is never a person. */
    aiPresenceByContentId?: Record<string, AiPresenceView[]>;
  };
}

// react-arborist's drag source type. Must match `type: "NODE"` in
// node_modules/react-arborist/dist/main/dnd/drag-hook.js so the tab strip
// registers as a valid drop target — otherwise react-dnd's window-level
// dragover handler stamps dropEffect="none" and the browser silently
// suppresses the drop event (same constraint as the chat composer's target).
const ARBORIST_DRAG_TYPE = "NODE";

interface ArboristDragItem {
  id: string;
  dragIds: string[];
}

const PRESENCE_POLL_INTERVAL_MS = 10_000;
const VISITOR_ADJECTIVES = ["Silver", "Quiet", "Golden", "Bright", "Gentle", "Blue"];
const VISITOR_TRAITS = ["Windy", "Curious", "Clever", "Sunny", "Brisk", "Calm"];
const VISITOR_ANIMALS = ["Raccoon", "Fox", "Heron", "Otter", "Finch", "Badger"];

function hashString(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(index);
    hash |= 0;
  }
  return Math.abs(hash);
}

function getInitials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0] ?? ""}${words[1][0] ?? ""}`.toUpperCase();
  }
  return (words[0]?.slice(0, 2) || "?").toUpperCase();
}

function getVisitorName(seed: string) {
  const hash = hashString(seed);
  return [
    VISITOR_ADJECTIVES[hash % VISITOR_ADJECTIVES.length],
    VISITOR_TRAITS[Math.floor(hash / 7) % VISITOR_TRAITS.length],
    VISITOR_ANIMALS[Math.floor(hash / 17) % VISITOR_ANIMALS.length],
  ].join(" ");
}

function formatSessionStart(firstSeenAt: number) {
  if (!firstSeenAt) return "Viewing now";
  return `Viewing since ${new Date(firstSeenAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  })}`;
}

function groupPresenceSessions(sessions: TabPresenceSession[]): PresenceDisplayGroup[] {
  const groups = new Map<string, PresenceDisplayGroup>();

  for (const session of sessions) {
    const displayName =
      session.displayName?.trim() || getVisitorName(session.sessionId || session.userId);
    const key = session.isAnonymous
      ? session.userId || session.sessionId
      : session.userId || displayName;
    const existing = groups.get(key);

    if (existing) {
      existing.surfaceCount += session.surfaceCount;
      existing.sessionCount += 1;
      existing.firstSeenAt = Math.min(existing.firstSeenAt, session.firstSeenAt || Date.now());
      if (!existing.avatarUrl && session.avatarUrl) {
        existing.avatarUrl = session.avatarUrl;
      }
      // Promote to active if any session in the group is actively synced.
      if (isActiveTransport(session.transportState)) {
        existing.hasActiveTransport = true;
      }
    } else {
      groups.set(key, {
        key,
        displayName,
        avatarUrl: session.avatarUrl,
        isAnonymous: session.isAnonymous,
        surfaceCount: session.surfaceCount,
        sessionCount: 1,
        firstSeenAt: session.firstSeenAt || Date.now(),
        colorSeed: session.userId || session.sessionId,
        hasActiveTransport: isActiveTransport(session.transportState),
      });
    }
  }

  return Array.from(groups.values()).sort((left, right) => left.firstSeenAt - right.firstSeenAt);
}

function TabPresenceDiscs({
  sessions,
  aiPresence,
  anchorRect,
}: {
  sessions: TabPresenceSession[];
  aiPresence: AiPresenceView[];
  anchorRect: DOMRect | null;
}) {
  if (sessions.length === 0 && aiPresence.length === 0) return null;
  if (!anchorRect || typeof document === "undefined") return null;

  const groups = groupPresenceSessions(sessions);
  const visibleGroups = groups.slice(0, 4);
  const hiddenGroups = groups.slice(4);
  const top = Math.max(4, anchorRect.top - 10);
  const left = Math.min(
    window.innerWidth - 36,
    Math.max(4, anchorRect.right - 68)
  );

  return createPortal(
    <div
      className="group/presence fixed z-40 flex max-w-[8rem] items-center overflow-visible pr-1"
      style={{ left, top }}
    >
      {visibleGroups.map((group, index) => {
        const initials = getInitials(group.displayName);
        const colorIndex = hashString(group.colorSeed) % 5;
        const activeColors = [
          "bg-blue-500",
          "bg-emerald-500",
          "bg-violet-500",
          "bg-amber-500",
          "bg-rose-500",
        ];
        // Active transport → coloured avatar. Dormant (sleeping/cooling down) → grey.
        const avatarColorClass = group.hasActiveTransport
          ? activeColors[colorIndex]
          : "bg-gray-400 dark:bg-gray-500";

        return (
          <div
            key={group.key}
            className="group/card relative -ml-2 first:ml-0 transition-all duration-150 group-hover/presence:ml-1"
            style={{ zIndex: groups.length - index }}
          >
            <div
              className={`flex h-6 w-6 items-center justify-center overflow-hidden rounded-full border-2 border-background text-[10px] font-semibold uppercase text-white shadow-sm transition-colors duration-300 ${avatarColorClass}`}
              aria-label={group.displayName}
            >
              {group.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={group.avatarUrl}
                  alt=""
                  className={`h-full w-full object-cover ${group.hasActiveTransport ? "" : "opacity-60"}`}
                />
              ) : (
                initials
              )}
            </div>
            <div className="pointer-events-none absolute left-1/2 top-7 z-50 w-44 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1.5 text-xs text-popover-foreground opacity-0 shadow-md transition-opacity delay-300 group-hover/card:opacity-100">
              <p className="truncate font-medium">{group.displayName}</p>
              {group.isAnonymous ? (
                <p className="text-muted-foreground">Public viewer</p>
              ) : (
                <>
                  <p className="text-muted-foreground">{formatSessionStart(group.firstSeenAt)}</p>
                  <p className="text-muted-foreground">
                    {group.hasActiveTransport ? "Live" : "Idle"} ·{" "}
                    {group.sessionCount} {group.sessionCount === 1 ? "session" : "sessions"} ·{" "}
                    {group.surfaceCount} {group.surfaceCount === 1 ? "view" : "views"}
                  </p>
                </>
              )}
            </div>
          </div>
        );
      })}
      {aiPresence.map((ai) => (
        // An AI is drawn as a square "AI" chip, never as a person's disc, and its tooltip
        // says what it is doing ("ChatGPT is reading", "Claude edited this 20 s ago").
        <div
          key={`ai:${ai.client}`}
          className={`group/card relative transition-all duration-150 group-hover/presence:ml-1 ${sessions.length > 0 ? "-ml-1" : ""} first:ml-0`}
        >
          <div
            className="flex h-6 items-center justify-center rounded-md border-2 border-background bg-violet-600 px-1 text-[10px] font-semibold text-white shadow-sm"
            aria-label={ai.label}
          >
            AI
          </div>
          <div className="pointer-events-none absolute left-1/2 top-7 z-50 w-48 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1.5 text-xs text-popover-foreground opacity-0 shadow-md transition-opacity delay-300 group-hover/card:opacity-100">
            <p className="truncate font-medium">{ai.label}</p>
            <p className="text-muted-foreground">An AI connected to your garden</p>
          </div>
        </div>
      ))}
      {hiddenGroups.length > 0 ? (
        <div className="group/card relative -ml-2 transition-all duration-150 group-hover/presence:ml-1">
          <div className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-background bg-muted text-[10px] font-semibold text-muted-foreground">
            +{hiddenGroups.length}
          </div>
          <div className="pointer-events-none absolute left-1/2 top-7 z-50 w-52 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1.5 text-xs text-popover-foreground opacity-0 shadow-md transition-opacity delay-300 group-hover/card:opacity-100">
            <p className="mb-1 font-medium">Other viewers</p>
            {hiddenGroups.slice(0, 8).map((group) => (
              <p key={group.key} className="truncate text-muted-foreground">
                {group.displayName}
                {group.sessionCount > 1 ? ` · ${group.sessionCount} sessions` : ""}
              </p>
            ))}
          </div>
        </div>
      ) : null}
    </div>,
    document.body
  );
}

interface MainPanelHeaderProps {
  paneId: WorkspacePaneId;
  draggedTabId: string | null;
  onTabDragStart: (tabId: string, paneId: WorkspacePaneId) => void;
  onTabDragEnd: () => void;
  onTabDrop: (paneId: WorkspacePaneId, beforeTabId?: string | null) => void;
}

const EMPTY_TAB_IDS: string[] = [];

export function MainPanelHeader({
  paneId,
  draggedTabId,
  onTabDragStart,
  onTabDragEnd,
  onTabDrop,
}: MainPanelHeaderProps) {
  const glass1 = getSurfaceStyles("glass-1");
  // Charter identity for tabs (owner, 2026-09-04): tab data carries no note
  // metadata, so charter-marked notes rendered the generic note icon here
  // while the tree showed ScrollText. The id cache (fed by tree loads)
  // restores the same full icon swap the tree does.
  const charterIds = useCharterIdsStore((state) => state.ids);
  const layoutMode = useContentStore((state) => state.layoutMode);
  const activePaneId = useContentStore((state) => state.activePaneId);
  const pane = useContentStore((state) => state.panes[paneId]);
  const allPanes = useContentStore((state) => state.panes);
  const tabsById = useContentStore((state) => state.tabs);
  const activateContentTab = useContentStore((state) => state.activateContentTab);
  // Tabs picked in THIS pane (⌘/Ctrl-click, Shift-click). Another pane's
  // selection is not ours: the store holds one pane at a time.
  const selectedTabIds = useTabSelectionStore((state) =>
    state.paneId === paneId ? state.tabIds : EMPTY_TAB_IDS,
  );
  const closeContentTab = useContentStore((state) => state.closeContentTab);
  const updateContentTab = useContentStore((state) => state.updateContentTab);
  const openContentInPane = useContentStore((state) => state.openContentInPane);
  // True while any file-tree node drag is in flight (people nodes never
  // publish to the drag store, so they read as "no drag").
  const isTreeNodeDragging = useTreeDragStore((state) => state.draggingNode !== null);
  // Gate the per-tab title back-fill until the workspace snapshot has resolved:
  // it names every open tab from contentMeta, so back-filling earlier would fire
  // one redundant content fetch per tab on every cold load.
  const workspaceStoreReady = useWorkspaceStore((state) => state.hasLoadedOnce);
  const shellTabMenuSections = useExtensionShellTabMenuSections();
  const headerPathname = usePathname();
  const isPanelEmbed = headerPathname?.startsWith("/embed/panel") ?? false;

  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [tabMenu, setTabMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);
  // Boundary-checked placement for the tab menu, filled in after the hidden
  // measure pass below. Null means "not measured yet" — render hidden at the
  // raw pointer position.
  const [tabMenuPosition, setTabMenuPosition] = useState<{
    x: number;
    y: number;
    maxHeight: number;
  } | null>(null);
  const tabMenuRef = useRef<HTMLDivElement>(null);
  const [presenceByContentId, setPresenceByContentId] = useState<
    Record<string, TabPresenceSession[]>
  >({});
  const [aiPresenceByContentId, setAiPresenceByContentId] = useState<Record<string, AiPresenceView[]>>({});
  const [tabRects, setTabRects] = useState<Record<string, DOMRect | null>>({});
  const renameInputRef = useRef<HTMLInputElement>(null);
  const tabElementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const tabScrollerRef = useRef<HTMLDivElement | null>(null);
  // Insertion point for a file-tree drag hovering this strip: `index` is the
  // slot the tab would land in (0..tabs.length), `left` the caret's x offset
  // in the scroller's content coordinates.
  const [treeDropTarget, setTreeDropTarget] = useState<{
    index: number;
    left: number;
  } | null>(null);
  const treeDropIndexRef = useRef<number | null>(null);
  const isActivePane = activePaneId === paneId;

  const startRename = useCallback((tabId: string, currentTitle: string) => {
    setEditingTabId(tabId);
    setEditingTitle(currentTitle);
    // Focus input on next tick after render
    setTimeout(() => renameInputRef.current?.select(), 0);
  }, []);

  const commitRename = useCallback(async (
    tab: { id: string; contentId: string; title: string; contentType: string | null }
  ) => {
    const newTitle = editingTitle.trim();
    setEditingTabId(null);
    if (!newTitle || newTitle === tab.title) return;

    // Optimistic update
    updateContentTab(tab.contentId, { title: newTitle });

    try {
      const isPageTemplate = tab.contentType === "page-template";
      const response = await fetch(
        isPageTemplate
          ? `/api/content/page-templates/${tab.contentId}`
          : `/api/content/content/${tab.contentId}`,
        {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: newTitle }),
        }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok || (!isPageTemplate && !result?.success)) {
        throw new Error(
          isPageTemplate
            ? result?.error || "Failed to rename template"
            : result?.error?.message || "Failed to rename"
        );
      }
      if (!isPageTemplate) {
        window.dispatchEvent(
          new CustomEvent("content-updated", {
            detail: {
              contentId: tab.contentId,
              updates: { title: newTitle },
            },
          }),
        );
      }
    } catch {
      // Revert on failure
      updateContentTab(tab.contentId, { title: tab.title });
      toast.error("Failed to rename");
    }
  }, [editingTitle, updateContentTab]);

  const cancelRename = useCallback(() => {
    setEditingTabId(null);
  }, []);

  const tabs = useMemo(
    () =>
      (pane?.tabIds ?? [])
        .map((tabId) => tabsById[tabId])
        .filter(Boolean),
    [pane?.tabIds, tabsById]
  );
  const tabContentIds = useMemo(
    () => Array.from(new Set(tabs.map((tab) => tab.contentId).filter(Boolean))),
    [tabs]
  );
  const tabMenuTab = tabMenu ? tabsById[tabMenu.tabId] : null;

  const tabFilters = useWorkspaceTabFilterStore(selectActiveTabFilters);
  // The active workspace's filters apply, but only for types that still have
  // a pane-attached tab — a saved filter whose affordance is gone from the
  // bar must not keep hiding tabs (it stays stored and re-applies visibly
  // when a tab of its type opens again). Pane-attached, not tabsById: the
  // tabs record accumulates entries across workspace switches.
  const effectiveTabFilters = useMemo(() => {
    const presentKeys = new Set(
      collectPaneAttachedTabs(allPanes, tabsById).map((tab) =>
        getTabIconGroupKey(tab.contentType)
      )
    );
    return getEffectiveTabFilters(tabFilters, presentKeys);
  }, [tabFilters, allPanes, tabsById]);
  // View-only filter: hidden tabs stay open (and active content stays put);
  // they just don't render in the strip.
  const visibleTabs = useMemo(
    () =>
      tabs.filter((tab) =>
        isTabGroupVisible(effectiveTabFilters, getTabIconGroupKey(tab.contentType))
      ),
    [tabs, effectiveTabFilters]
  );

  // Map a drag's viewport x to the tab slot it would insert into: a cursor
  // past a tab's midpoint pushes the insertion point behind that tab. Also
  // yields the caret position (boundary between the neighboring tabs) in the
  // scroller's content coordinates, so the indicator scrolls with the tabs.
  const computeTreeDropTarget = useCallback(
    (clientX: number): { index: number; left: number } | null => {
      const scroller = tabScrollerRef.current;
      if (!scroller) return null;
      const scrollerRect = scroller.getBoundingClientRect();
      const toLocalX = (viewportX: number) =>
        viewportX - scrollerRect.left + scroller.scrollLeft;

      let index = 0;
      let boundary = 5; // empty strip: caret sits at the leading edge
      for (const tab of visibleTabs) {
        const element = tabElementsRef.current.get(tab.id);
        if (!element) continue;
        const rect = element.getBoundingClientRect();
        if (clientX >= rect.left + rect.width / 2) {
          index += 1;
          boundary = toLocalX(rect.right);
        } else {
          boundary = toLocalX(rect.left);
          break;
        }
      }
      return { index, left: Math.max(0, boundary - 1) };
    },
    [visibleTabs]
  );

  const handleTreeNodeDrop = useCallback(
    (clientX: number) => {
      const { draggingNode, draggingNodes } = useTreeDragStore.getState();
      const nodesToOpen =
        draggingNodes.length > 0
          ? draggingNodes
          : draggingNode
            ? [draggingNode]
            : [];
      if (nodesToOpen.length === 0) return;

      const target = computeTreeDropTarget(clientX);
      const beforeTabId = target ? visibleTabs[target.index]?.id ?? null : null;

      // Each node opens before the same anchor, so a multi-drag lands in
      // selection order. Pinned + non-temporary: an explicit drop is a
      // deliberate open, not a preview.
      for (const dropped of nodesToOpen) {
        openContentInPane(dropped.id, paneId, {
          title: dropped.title,
          contentType: dropped.contentType,
          pin: true,
          temporary: false,
          beforeTabId,
        });
      }
    },
    [computeTreeDropTarget, openContentInPane, paneId, visibleTabs]
  );

  const [{ isTreeDropHover }, connectTreeDrop] = useDrop<
    ArboristDragItem,
    void,
    { isTreeDropHover: boolean }
  >(
    () => ({
      accept: ARBORIST_DRAG_TYPE,
      canDrop: () => useTreeDragStore.getState().draggingNode !== null,
      hover: (_item, monitor) => {
        const offset = monitor.getClientOffset();
        if (!offset) return;
        const target = computeTreeDropTarget(offset.x);
        if (!target) return;
        if (treeDropIndexRef.current !== target.index) {
          treeDropIndexRef.current = target.index;
          setTreeDropTarget(target);
        }
      },
      drop: (_item, monitor) => {
        const offset = monitor.getClientOffset();
        if (offset) handleTreeNodeDrop(offset.x);
      },
      collect: (monitor) => ({
        isTreeDropHover: monitor.isOver() && monitor.canDrop(),
      }),
    }),
    [computeTreeDropTarget, handleTreeNodeDrop]
  );

  useEffect(() => {
    if (isTreeDropHover) return;
    treeDropIndexRef.current = null;
    setTreeDropTarget(null);
  }, [isTreeDropHover]);

  const updateTabRects = useCallback(() => {
    // A tab scrolled out of its strip still has a rect — off to the side,
    // often over the NEXT pane — and its disc, drawn at fixed coordinates,
    // floated there with no tab under it. Only tabs whose middle is inside
    // the strip's visible span get a disc.
    const strip = tabScrollerRef.current?.getBoundingClientRect() ?? null;
    const nextRects: Record<string, DOMRect | null> = {};
    for (const tab of visibleTabs) {
      const rect = tabElementsRef.current.get(tab.id)?.getBoundingClientRect() ?? null;
      const middle = rect ? rect.left + rect.width / 2 : 0;
      nextRects[tab.id] =
        rect && (!strip || (middle >= strip.left && middle <= strip.right)) ? rect : null;
    }
    setTabRects(nextRects);
  }, [visibleTabs]);
  // The presence poll re-measures through this, so its lifecycle stays tied to
  // WHICH content is open, not to every change of the visible tab list.
  const updateTabRectsRef = useRef(updateTabRects);
  useEffect(() => {
    updateTabRectsRef.current = updateTabRects;
  }, [updateTabRects]);

  useEffect(() => {
    updateTabRects();

    const handleWindowChange = () => updateTabRects();
    window.addEventListener("resize", handleWindowChange);
    window.addEventListener("scroll", handleWindowChange, true);

    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(handleWindowChange);
    for (const tab of visibleTabs) {
      const element = tabElementsRef.current.get(tab.id);
      if (element) resizeObserver?.observe(element);
    }
    // A tab can MOVE without resizing — the side panels lay out after mount,
    // a sidebar opens, closes or is dragged — and the presence discs are
    // drawn at fixed viewport coordinates measured here. Watching only the
    // tabs left those coordinates stale, so a collaborator's disc sat where
    // the tab used to be (often behind a sidebar) and showed in one window
    // but not the other (owner report, 2026-10-08). The strip and the header
    // around it DO resize when the panels shift.
    const strip = tabScrollerRef.current;
    if (strip) {
      resizeObserver?.observe(strip);
      if (strip.parentElement) resizeObserver?.observe(strip.parentElement);
    }

    return () => {
      window.removeEventListener("resize", handleWindowChange);
      window.removeEventListener("scroll", handleWindowChange, true);
      resizeObserver?.disconnect();
    };
  }, [visibleTabs, updateTabRects]);

  useEffect(() => {
    if (tabContentIds.length === 0) {
      setPresenceByContentId({});
      setAiPresenceByContentId({});
      return;
    }

    let isCancelled = false;
    const sessionId = getCollaborationBrowserSessionId();

    const fetchPresence = async () => {
      try {
        const params = new URLSearchParams({
          contentIds: tabContentIds.join(","),
          excludeSessionId: sessionId,
        });
        const response = await fetch(`/api/collaboration/presence?${params.toString()}`, {
          credentials: "include",
        });
        if (!response.ok) return;

        const result = (await response.json()) as PresenceSnapshotResponse;
        if (!result.success || !result.data || isCancelled) return;

        setPresenceByContentId(result.data.presenceByContentId);
        setAiPresenceByContentId(result.data.aiPresenceByContentId ?? {});
        // Fresh discs get fresh positions, whatever moved since the last poll.
        updateTabRectsRef.current();
      } catch {
        // Presence is advisory; the tab UI should not block navigation.
      }
    };

    void fetchPresence();
    // Hidden tabs do not poll — presence is advisory chrome, and nobody is
    // looking at the tab strip in a backgrounded window. Each call is a
    // Postgres read, so an ungated 10 s interval keeps the database from ever
    // reaching its autosuspend threshold.
    // per-tab: this polls THIS tab's open contentIds, so another tab's answer
    // would be the wrong one.
    const unregisterPoll = registerPollingTask({
      id: "main-panel-tab-presence",
      intervalMs: PRESENCE_POLL_INTERVAL_MS,
      run: fetchPresence,
    });
    // Catch up immediately on return rather than making someone stare at stale
    // tab chrome for up to a full interval.
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") void fetchPresence();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      isCancelled = true;
      unregisterPoll();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [tabContentIds]);

  useEffect(() => {
    if (!tabMenu) return;

    const closeMenu = () => setTabMenu(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };

    window.addEventListener("click", closeMenu);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("click", closeMenu);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [tabMenu]);

  // Two-phase placement (same recipe as ContextMenu): the menu renders hidden
  // at the raw pointer position, gets measured, then moves to a spot that
  // clears the viewport edges. Anchoring a 224px-wide menu at the pointer put
  // it off-screen for the rightmost tab, which is by definition within its own
  // width of the right edge.
  useEffect(() => {
    if (!tabMenu) return;

    const timeoutId = setTimeout(() => {
      const menuRect = tabMenuRef.current?.getBoundingClientRect();
      if (!menuRect) return;
      setTabMenuPosition(
        calculateMenuPosition({
          triggerPosition: { x: tabMenu.x, y: tabMenu.y },
          menuDimensions: { width: menuRect.width, height: menuRect.height },
        })
      );
    }, 0);

    return () => clearTimeout(timeoutId);
  }, [tabMenu]);

  // Close the active tab. Cmd+W and Cmd+Shift+W never reach the page — browsers
  // reserve them for Close Tab / Close Window — so we bind the two W chords that
  // do survive:
  //   Cmd+Alt+W  / Ctrl+Alt+W — primary; unbound in Chrome, Vivaldi, Edge, Firefox
  //   Cmd+Ctrl+W             — macOS fallback, since Safari takes Cmd+Alt+W
  //                            for Close Other Tabs
  // Deliberately no isTyping guard: neither chord means anything to a text field,
  // and the tab you want to close is usually the one you're editing.
  useEffect(() => {
    if (!isActivePane) return;
    const activeTabId = pane?.activeTabId;
    if (!activeTabId) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.shiftKey) return;
      if (!(event.metaKey || event.ctrlKey)) return;

      // Alt rewrites event.key on macOS (Alt+W yields "∑"), so match the physical
      // key first and fall back to the character for non-QWERTY layouts.
      if (event.code !== "KeyW" && event.key.toLowerCase() !== "w") return;

      // Cmd+Alt+W / Ctrl+Alt+W, or Cmd+Ctrl+W on macOS.
      if (!event.altKey && !(event.metaKey && event.ctrlKey)) return;

      event.preventDefault();
      closeContentTab(activeTabId);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [closeContentTab, isActivePane, pane?.activeTabId]);

  // Keep the active tab on screen. The strip is `overflow-x-auto` with the
  // scrollbar hidden, so once it overflows a newly opened tab lands past the
  // right edge and the only sign it opened is a sliver of its title. `inline:
  // "nearest"` scrolls the minimum distance and is a no-op when the tab is
  // already visible, so an ordinary click on a visible tab never moves the
  // strip. `block: "nearest"` keeps this from scrolling the PAGE vertically,
  // which `scrollIntoView` otherwise does for free.
  useEffect(() => {
    const activeTabId = pane?.activeTabId;
    if (!activeTabId) return;
    const element = tabElementsRef.current.get(activeTabId);
    if (!element || !tabScrollerRef.current) return;
    element.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [pane?.activeTabId]);

  useEffect(() => {
    // Wait for the workspace snapshot: backfillTabMeta names tabs from
    // contentMeta, which resolves the common case without a fetch. Only tabs
    // genuinely uncovered by the snapshot fall through to this per-tab fetch.
    if (!workspaceStoreReady) return;
    const loading = tabs.filter((tab) => tab.title === "Loading...");
    // Virtual tabs (an extension's "reader:research") have no node to fetch:
    // their owner names them.
    for (const tab of loading) {
      if (!resolveExtensionVirtualContentType(tab.contentId)) continue;
      const title = resolveExtensionVirtualTitle(tab.contentId);
      if (title) updateContentTab(tab.contentId, { title });
    }
    const pendingTabs = loading.filter((tab) => !resolveExtensionVirtualContentType(tab.contentId));
    if (pendingTabs.length === 0) return;

    let isCancelled = false;

    void Promise.all(
      pendingTabs.map(async (tab) => {
        try {
          const response = await fetch(
            tab.contentType === "page-template"
              ? `/api/content/page-templates/${tab.contentId}`
              : `/api/content/content/${tab.contentId}`,
            {
              credentials: "include",
            }
          );
          if (!response.ok) return;

          const result = await response.json();
          if (isCancelled) return;

          if (tab.contentType === "page-template") {
            updateContentTab(tab.contentId, {
              title: result.title,
              contentType: "page-template",
            });
            return;
          }

          if (!result.success) return;
          updateContentTab(tab.contentId, {
            title: result.data.title,
            contentType: result.data.contentType,
          });
        } catch {
          // Ignore hydration failures for unloaded tabs.
        }
      })
    );

    return () => {
      isCancelled = true;
    };
  }, [tabs, updateContentTab, workspaceStoreReady]);

  return (
    <>
      <div
        className={`relative z-40 flex w-full max-w-full shrink-0 items-center overflow-hidden border-b transition-colors ${
          isTreeDropHover
            ? "border-gold-primary/50 bg-gold-primary/[0.08] dark:bg-gold-primary/[0.12]"
            : isTreeNodeDragging
              ? "border-gold-primary/25 bg-gold-primary/[0.03] dark:bg-gold-primary/[0.06]"
              : "border-white/10 bg-white/[0.06] dark:bg-black/[0.5]"
        }`}
        style={{
          backdropFilter: glass1.backdropFilter,
        }}
      >
        {/* A tab's full name after a 1 s rest (owner ask, 2026-10-08: titles
            truncate, and the browser's own tooltip was unreliable). Moving
            to a neighbour while one is showing skips the wait. */}
        <TooltipProvider delayDuration={TAB_TITLE_TOOLTIP_DELAY_MS} skipDelayDuration={300}>
        <div
          ref={(element) => {
            tabScrollerRef.current = element;
            connectTreeDrop(element);
          }}
          className="relative flex min-w-0 max-w-full flex-1 items-stretch overflow-x-auto scrollbar-hide pr-1"
        >
          {visibleTabs.length === 0 ? (
            <div className="flex items-center px-2 py-1.5 text-xs font-medium uppercase tracking-[0.18em] text-gray-500 dark:text-gray-400">
              {tabs.length === 0
                ? getPaneLabel(layoutMode, paneId)
                : `${tabs.length} ${tabs.length === 1 ? "tab" : "tabs"} hidden by filters`}
            </div>
          ) : visibleTabs.map((tab) => {
            const isCharter =
              charterIds.has(tab.contentId) &&
              (tab.contentType === "note" || tab.contentType === null);
            const isActive = tab.id === pane?.activeTabId;
            const isDragging = draggedTabId === tab.id;
            const isSelected = selectedTabIds.includes(tab.id);

            return (
              <Tooltip key={tab.id}>
              <TooltipTrigger asChild>
              <div
                ref={(node) => {
                  if (node) {
                    tabElementsRef.current.set(tab.id, node);
                  } else {
                    tabElementsRef.current.delete(tab.id);
                  }
                }}
                className={`group relative flex min-w-[6rem] max-w-[22rem] shrink items-center gap-1.5 overflow-hidden border-r border-r-black/[0.08] px-2 py-1.5 text-[13px] transition-colors dark:border-r-white/10 ${
                  isActive
                    ? "border-b-2 border-gold-primary bg-black/[0.04] text-gold-primary shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:bg-white/[0.04]"
                    : "text-gray-600 hover:bg-black/[0.035] hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/[0.05] dark:hover:text-white data-[spring-hover=on]:bg-black/[0.035] data-[spring-hover=on]:text-gray-900 dark:data-[spring-hover=on]:bg-white/[0.05] dark:data-[spring-hover=on]:text-white"
                } ${isSelected ? "bg-gold-primary/15 ring-1 ring-inset ring-gold-primary/60" : ""} ${isDragging ? "cursor-grabbing opacity-60" : "cursor-grab"}`}
                // A drag doesn't trigger :hover, so a drag resting here gets
                // the hover look through `data-spring-hover` (set by
                // use-spring-tabs.ts) — the cue to hold until the tab opens.
                data-pane-id={paneId}
                // Hit-tested by spring-loaded tabs (use-spring-tabs.ts): a
                // drag resting here opens this tab.
                data-tab-id={tab.id}
                // Tabs truncate at 22rem — the full name shows in the tooltip
                // below after a rest. No native title as well: two tooltips.
                title={
                  editingTabId === tab.id
                    ? "Rename — Enter to save, Esc to cancel"
                    : undefined
                }
                draggable
                onPointerEnter={() => {
                  // Best-effort prefetch for inactive tabs — the active tab
                  // is already loaded. Warms the server cache so a click
                  // hits in <1ms.
                  if (!isActive && tab.contentId) {
                    prefetchContent(tab.contentId);
                  }
                }}
                onContextMenu={(event) => {
                  if (shellTabMenuSections.length === 0 && !isPanelEmbed) return;
                  event.preventDefault();
                  // Clear the previous placement so the new menu measures from
                  // scratch instead of flashing at the last tab's position.
                  setTabMenuPosition(null);
                  setTabMenu({ tabId: tab.id, x: event.clientX, y: event.clientY });
                }}
                onDragStart={(event) => {
                  // Move by default; Alt at the drop duplicates into a
                  // workplace (the strip's own reorder only ever moves).
                  event.dataTransfer.effectAllowed = "copyMove";
                  event.dataTransfer.setData("text/plain", tab.id);
                  event.dataTransfer.setData(TAB_DRAG_MIME, tab.id);
                  // Targets outside this pane subtree (the workplaces
                  // affordance) read the drag from the store, not from
                  // dataTransfer, which is opaque until the drop.
                  const self: DraggingTab = {
                    id: tab.id,
                    contentId: tab.contentId,
                    title: tab.title,
                    contentType: tab.contentType,
                    paneId,
                  };
                  // Dragging a picked tab carries every picked tab; dragging
                  // an unpicked one drops the selection and carries just it.
                  const picked = useTabSelectionStore.getState();
                  const carrying =
                    picked.paneId === paneId &&
                    picked.tabIds.length > 1 &&
                    picked.tabIds.includes(tab.id);
                  if (carrying) {
                    self.group = visibleTabs
                      .filter((candidate) => picked.tabIds.includes(candidate.id))
                      .map((candidate) => ({
                        id: candidate.id,
                        contentId: candidate.contentId,
                        title: candidate.title,
                        contentType: candidate.contentType,
                        paneId,
                      }));
                  } else {
                    picked.clear();
                  }
                  useTabDragStore.getState().setDraggingTab(self);
                  onTabDragStart(tab.id, paneId);
                }}
                onDragEnd={() => {
                  useTabDragStore.getState().setDraggingTab(null);
                  useTabSelectionStore.getState().clear();
                  onTabDragEnd();
                }}
                onDragOver={(event) => {
                  if (!draggedTabId || draggedTabId === tab.id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }}
                onDrop={(event) => {
                  if (!draggedTabId) return;
                  if (draggedTabId === tab.id) return;
                  event.preventDefault();
                  event.stopPropagation();
                  onTabDrop(paneId, tab.id);
                }}
              >
                <TabPresenceDiscs
                  sessions={presenceByContentId[tab.contentId] ?? []}
                  aiPresence={aiPresenceByContentId[tab.contentId] ?? []}
                  anchorRect={tabRects[tab.id] ?? null}
                />
                {editingTabId === tab.id ? (
                  <input
                    ref={renameInputRef}
                    type="text"
                    value={editingTitle}
                    onChange={(e) => setEditingTitle(e.target.value)}
                    onBlur={() => commitRename(tab)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); commitRename(tab); }
                      if (e.key === "Escape") { e.preventDefault(); cancelRename(); }
                    }}
                    className="min-w-0 flex-1 bg-transparent text-sm outline-none border-b border-gold-primary/60 focus:border-gold-primary"
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-left"
                    onClick={(event) => {
                      const selection = useTabSelectionStore.getState();
                      // ⌘/Ctrl toggles, Shift selects a run; neither opens the
                      // tab (the person is gathering, not navigating). A tab
                      // that can't leave this workplace (an extension's
                      // virtual tab) is never gathered.
                      if (
                        (event.metaKey || event.ctrlKey || event.shiftKey) &&
                        resolveTabMenuCapabilities(tab.contentId).move
                      ) {
                        event.preventDefault();
                        if (event.shiftKey) {
                          selection.range(
                            paneId,
                            visibleTabs.map((candidate) => candidate.id),
                            tab.id,
                            pane?.activeTabId ?? null,
                          );
                        } else {
                          const active = visibleTabs.find((candidate) => candidate.id === pane?.activeTabId);
                          selection.toggle(
                            paneId,
                            tab.id,
                            active && resolveTabMenuCapabilities(active.contentId).move ? active.id : null,
                          );
                        }
                        return;
                      }
                      selection.clear();
                      activateContentTab(tab.id);
                    }}
                    onDoubleClick={(e) => { e.preventDefault(); startRename(tab.id, tab.title); }}
                  >
                    <TabIcon
                      contentId={tab.contentId}
                      contentType={tab.contentType}
                      title={tab.title}
                      charter={isCharter}
                    />
                    <span className="truncate">{tab.title}</span>
                  </button>
                )}
                <span className="absolute inset-y-0 right-0 flex items-center px-1 opacity-0 group-hover:opacity-100 group-data-[spring-hover=on]:opacity-100 transition-opacity duration-150">
                  <button
                    type="button"
                    className={`rounded p-0.5 transition-colors ${
                      isActive
                        ? "bg-[#f5f1e8] text-gold-primary hover:bg-[#ede7d5] dark:bg-[#2a2218]"
                        : "bg-white text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:bg-[#1e2830] dark:text-gray-300 dark:hover:bg-[#253340]"
                    }`}
                    aria-label={`Close ${tab.title}`}
                    // Overrides the tab's own title so hovering the X reads as
                    // "close", not as the filename tooltip.
                    title={`Close ${tab.title}`}
                    // Closing a tab never activates it: the pane doesn't take
                    // focus for this press (a tab in the OTHER pane would
                    // otherwise become the focused content and pull the right
                    // sidebar to it), and the button doesn't take keyboard focus.
                    data-keeps-pane-focus=""
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation();
                      closeContentTab(tab.id);
                    }}
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </span>
              </div>
              </TooltipTrigger>
              {editingTabId === tab.id || isDragging ? null : (
                <TooltipContent
                  side="bottom"
                  align="start"
                  className="max-w-[28rem] break-words border border-black/10 bg-white text-gray-900 shadow-md dark:border-white/10 dark:bg-gray-900 dark:text-gray-100"
                >
                  {tab.title || "Untitled"}
                </TooltipContent>
              )}
              </Tooltip>
            );
          })}
          {/* "+" — add content to this pane via the canonical tree picker.
              Sits to the right of the last tab, scrolling with the strip. */}
          <PaneTabAddButton
            onOpen={(target) =>
              openContentInPane(target.id, paneId, {
                title: target.title,
                contentType: target.contentType,
              })
            }
          />
          {isTreeDropHover && treeDropTarget ? (
            // Insertion caret for a file-tree drop: marks the exact slot the
            // tab will land in — before a tab, between tabs, or at the end.
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0.5 z-50 w-0.5 rounded-full bg-gold-primary shadow-[0_0_6px_rgba(201,168,108,0.6)]"
              style={{ left: treeDropTarget.left }}
            />
          ) : null}
        </div>
        </TooltipProvider>
      </div>
      {/* Portalled to the body so the menu escapes the header's stacking
          context — as a header child its z-50 could not paint above an
          expanded right sidebar. */}
      {tabMenu && tabMenuTab && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={tabMenuRef}
              data-tab-menu=""
              className="fixed z-[120] min-w-56 overflow-y-auto rounded-md border border-white/10 bg-white/95 p-1 text-sm text-gray-900 shadow-lg backdrop-blur-sm dark:bg-gray-900/95 dark:text-gray-100"
              style={
                tabMenuPosition
                  ? {
                      left: tabMenuPosition.x,
                      top: tabMenuPosition.y,
                      maxHeight: tabMenuPosition.maxHeight,
                    }
                  : { left: tabMenu.x, top: tabMenu.y, visibility: "hidden" }
              }
              onClick={(event) => event.stopPropagation()}
            >
              {/* Side panel only: project this tab onto the page. Drag-to-corner
                  gives precise placement; this is the one-click default. */}
              {isPanelEmbed && tabMenuTab.contentId ? (
                <>
                  <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">
                    Page
                  </div>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/10"
                    onClick={() => {
                      requestOverlayOpen(tabMenuTab.contentId as string);
                      setTabMenu(null);
                    }}
                  >
                    Open as overlay
                  </button>
                </>
              ) : null}
              {shellTabMenuSections.map((Section) =>
                createElement(Section, {
                  key: Section.displayName ?? Section.name,
                  tab: tabMenuTab,
                  closeMenu: () => setTabMenu(null),
                })
              )}
            </div>,
            document.body
          )
        : null}
    </>
  );
}
