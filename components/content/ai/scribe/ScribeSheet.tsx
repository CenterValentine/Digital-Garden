"use client";

/**
 * ScribeSheet (SCRIBE-PLAN P8 option A — the command sheet).
 *
 * A top-anchored sheet that drops over the tri-panel, Spotlight-shaped:
 * session rail on the left, the current session (a `ChatPanel` with
 * `surface="scribe"`) on the right. Escape or a backdrop click dismisses
 * it; the tri-panel stays exactly where it was. ⌘J / Ctrl+J toggles it from
 * anywhere except inside another editor's contenteditable.
 *
 * Session policy (P2): opening the sheet reuses the active session unless it
 * has sat idle longer than `SCRIBE_SESSION_IDLE_MS`, in which case a new one
 * is created and a transient "New session · N h idle" line appears above the
 * composer (persisting it onto the first message's metadata is a later PR).
 * "Created" means asked for: the server returns the person's blank session
 * when they have one (lib/features/conversations/blank-session.ts), so an idle
 * session nobody wrote in is reopened, not stacked beside a second blank one.
 *
 * Quick and Standard are included, so the chat needs no connection. Deep asks
 * for the user's Vercel AI Gateway; the picker says so when there is none.
 *
 * Mounted once by `ConditionalNotesLayout`, next to `ExtensionGlobalDialogs`.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PanelLeft, X } from "lucide-react";
import { ScribeFlourish } from "./ScribeFlourish";
import { ScribeIcon } from "./ScribeIcon";
import styles from "./scribe.module.css";
import { cn } from "@/lib/core/utils";
import { ChatPanel } from "@/components/content/ai/ChatPanel";
import { ScribeConsent } from "./ScribeConsent";
import {
  SCRIBE_SESSION_IDLE_MS,
  useScribeStore,
  type ScribeConnSummary,
} from "@/state/scribe-store";
import { ScribeSessionRail, fetchScribeSessions } from "./ScribeSessionRail";
import { toggleScribeSheet } from "./ScribeLauncher";
import { BRAND_ICON, ICON_BUTTON, PRIMARY_BUTTON } from "./scribe-classes";

/** Below the chat's portaled menus (z-130) and above the notes nav (z-100). */
const SHEET_Z_INDEX = 115;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

/** Keep Tab inside the sheet. Menus it opens portal to <body> and manage their own keys. */
function wrapTab(event: KeyboardEvent, sheet: HTMLElement) {
  if (!sheet.contains(event.target as Node)) return;
  const stops = [...sheet.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) return;
  const at = document.activeElement;
  if (event.shiftKey && (at === first || at === sheet)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && at === last) {
    event.preventDefault();
    first.focus();
  }
}

/** The nav bar's Scribe button, if one is on screen (full screen hides the bar). */
function visibleLauncher(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>("[data-scribe-launcher]")].find((el) => el.offsetParent !== null);
}

/**
 * The scrim's outline: all of it, minus a rounded hole over the launcher, so
 * the quill is seen writing instead of through the blur. The hole is the
 * button's own shape, and clicks pass through it.
 */
function scrimAround(scrim: HTMLElement, launcher: HTMLElement | undefined): string {
  if (!launcher) return "";
  const { left: x, top: y, width: w, height: h } = launcher.getBoundingClientRect();
  const r = parseFloat(getComputedStyle(launcher).borderTopLeftRadius) || 0;
  const hole = `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;
  return `path(evenodd, "M0 0H${scrim.offsetWidth}V${scrim.offsetHeight}H0Z ${hole}")`;
}

async function createScribeSession(): Promise<string | null> {
  try {
    const res = await fetch("/api/conversations", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "scribe" }),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { id?: string } };
    return typeof body?.data?.id === "string" ? body.data.id : null;
  } catch {
    return null;
  }
}

export function ScribeSheet() {
  const open = useScribeStore((s) => s.open);
  const closeSheet = useScribeStore((s) => s.closeSheet);
  const activeSessionId = useScribeStore((s) => s.activeSessionId);
  const setActiveSession = useScribeStore((s) => s.setActiveSession);
  const setSessionBoundary = useScribeStore((s) => s.setSessionBoundary);
  const connections = useScribeStore((s) => s.connections);
  const setConnections = useScribeStore((s) => s.setConnections);
  const bumpSessions = useScribeStore((s) => s.bumpSessions);
  const scribeStreaming = useScribeStore((s) => s.scribeStreaming);

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const scrimRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const scrim = scrimRef.current;
    if (!open || !scrim) return;
    const cut = () => {
      scrim.style.clipPath = scrimAround(scrim, visibleLauncher());
    };
    cut();
    // The bar's right-hand group shifts the button when the name or the bell
    // badge arrives, so watch the group as well as the window.
    const group = visibleLauncher()?.parentElement;
    const observer = new ResizeObserver(cut);
    observer.observe(scrim);
    if (group) observer.observe(group);
    return () => observer.disconnect();
  }, [open]);

  // ── ⌘J / Ctrl+J toggle (global) + Escape (while open) ──
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const isToggle =
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === "j";
      if (isToggle) {
        // Typing in another editor keeps its own ⌘J; Scribe's composer and
        // the rail's search box are ours.
        const insideSheet = sheetRef.current?.contains(event.target as Node) ?? false;
        if (isEditableTarget(event.target) && !insideSheet) return;
        event.preventDefault();
        toggleScribeSheet();
        return;
      }
      if (!useScribeStore.getState().open) return;
      if (event.key === "Tab" && sheetRef.current) wrapTab(event, sheetRef.current);
      if (event.key === "Escape" && !innerSurfaceOpen) closeSheet();
    };
    // Escape closes one layer at a time. Menus opened from the sheet (chat
    // controls, the tree picker) close on the same keypress before this
    // listener runs, so whether one was open is read in the capture phase,
    // from its trigger's aria-expanded.
    let innerSurfaceOpen = false;
    const onKeyCapture = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      innerSurfaceOpen = Boolean(
        sheetRef.current?.querySelector('button[aria-expanded="true"][aria-haspopup]'),
      );
    };
    window.addEventListener("keydown", onKeyCapture, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKeyCapture, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [closeSheet]);

  // ── Connections (gateway gate for the setup card + the rung picker) ──
  // Loaded on open and refreshed on window focus so a connection added in
  // Settings is picked up when the user comes back.
  const [connectionsFailed, setConnectionsFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = () => {
      fetch("/api/ai/connections", { credentials: "include" })
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status));
          return r.json();
        })
        .then((body: { data?: { items?: ScribeConnSummary[] } }) => {
          if (cancelled) return;
          setConnections(body?.data?.items ?? []);
          setConnectionsFailed(false);
        })
        .catch(() => {
          // Keep what we had: a failed load is not "you have no connection".
          if (!cancelled) setConnectionsFailed(true);
        });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", load);
    };
  }, [open, setConnections]);

  // ── Session policy (P2): validate the active session once per open;
  // create one when there is none or it has gone idle. ──
  const validatedThisOpenRef = useRef(false);
  const ensuringRef = useRef(false);
  const [creating, setCreating] = useState(false);
  const [sessionFailed, setSessionFailed] = useState(false);
  // Narrow windows show the sessions OR the chat; from `md` up, both.
  const [railOpen, setRailOpen] = useState(false);

  const startNewSession = useCallback(
    async (boundary: { idleHours: number | null; previousSessionId: string | null } | null) => {
      setCreating(true);
      try {
        const id = await createScribeSession();
        setSessionFailed(!id);
        if (!id) return false;
        setRailOpen(false);
        setActiveSession(id);
        // The server hands back the caller's blank session instead of a second one, so "new" can
        // be the very session that sat idle: nothing was left behind, so no boundary line.
        setSessionBoundary(
          boundary && boundary.previousSessionId && boundary.previousSessionId !== id
            ? { reason: "idle", idleHours: boundary.idleHours, previousSessionId: boundary.previousSessionId }
            : null,
        );
        bumpSessions();
        return true;
      } finally {
        setCreating(false);
      }
    },
    [setActiveSession, setSessionBoundary, bumpSessions],
  );

  useEffect(() => {
    if (!open) {
      validatedThisOpenRef.current = false;
      return;
    }
    if (activeSessionId && validatedThisOpenRef.current) return;
    if (ensuringRef.current) return;
    ensuringRef.current = true;
    // Marked BEFORE the await: the idle check runs once per open. Creating
    // a session re-runs this effect mid-flight (activeSessionId changes), and
    // a later rail pick of an old session must show it, never re-check idle
    // and spawn a replacement.
    validatedThisOpenRef.current = true;
    let cancelled = false;
    void (async () => {
      try {
        const sessions = await fetchScribeSessions();
        if (cancelled) return;
        const current = activeSessionId
          ? sessions.find((s) => s.id === activeSessionId) ?? null
          : null;
        // No active session (first run, or it was deleted): adopt the newest
        // fresh session, else create.
        const candidate = current ?? sessions[0] ?? null;
        if (!candidate) {
          await startNewSession(null);
          return;
        }
        const last = new Date(candidate.lastMessageAt ?? candidate.updatedAt).getTime();
        const idleMs = Date.now() - (Number.isFinite(last) ? last : 0);
        if (idleMs > SCRIBE_SESSION_IDLE_MS) {
          await startNewSession({
            idleHours: Math.round(idleMs / (60 * 60 * 1000)),
            previousSessionId: candidate.id,
          });
          return;
        }
        if (candidate.id !== activeSessionId) setActiveSession(candidate.id);
      } catch {
        // The list didn't load. Creating one now would hide the real sessions.
        if (!cancelled && !activeSessionId) setSessionFailed(true);
      } finally {
        ensuringRef.current = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, activeSessionId, setActiveSession, startNewSession]);

  // ── Give focus back to whatever had it when the sheet closes ──
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    sheetRef.current?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);

  // ── Focus the composer whenever the sheet (re)opens on a session ──
  useEffect(() => {
    if (!open || !activeSessionId) return;
    const sheet = sheetRef.current;
    if (!sheet) return;
    // The composer is locked until the session's history loads, so wait for
    // it to become editable, and leave focus alone if the user moved it since.
    const focusedAtStart = document.activeElement;
    const tryFocus = () => {
      const composer = sheet.querySelector<HTMLElement>('[role="textbox"][contenteditable="true"]');
      if (!composer) return false;
      const at = document.activeElement;
      if (at === focusedAtStart || at === sheet || at === document.body) composer.focus();
      return true;
    };
    const observer = new MutationObserver(() => {
      if (tryFocus()) observer.disconnect();
    });
    const raf = requestAnimationFrame(() => {
      if (tryFocus()) return;
      observer.observe(sheet, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["contenteditable"],
      });
    });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [open, activeSessionId]);

  // The rail orders by lastMessageAt — refetch when a turn finishes.
  const wasStreamingRef = useRef(false);
  useEffect(() => {
    if (wasStreamingRef.current && !scribeStreaming) bumpSessions();
    wasStreamingRef.current = scribeStreaming;
  }, [scribeStreaming, bumpSessions]);

  const handleDeleted = useCallback(
    (id: string) => {
      bumpSessions();
      // The ensure-session effect creates a replacement when the active one goes.
      if (useScribeStore.getState().activeSessionId === id) setActiveSession(null);
    },
    [bumpSessions, setActiveSession],
  );

  const handleDeleteFromPanel = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (res.ok) handleDeleted(id);
    },
    [handleDeleted],
  );

  // Closed mid-turn, the chat stays mounted (hidden) so the turn keeps
  // streaming; the launcher's badge says so.
  // Neither flag is persisted, so the server and the first client render both
  // stop here and the portal below only ever runs in a browser.
  if (!open && !scribeStreaming) return null;

  return createPortal(
    <div
      className={cn("pointer-events-none fixed inset-0 items-start justify-center", open ? "flex" : "hidden")}
      style={{ zIndex: SHEET_Z_INDEX }}
    >
      {/* Backdrop: a click closes; the tri-panel underneath stays put. */}
      {/* theme-exempt: a scrim dims whatever is behind it, in every palette */}
      <div ref={scrimRef} aria-hidden onClick={closeSheet} className="pointer-events-auto absolute inset-0 bg-black/30 backdrop-blur-[2px]" />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="Scribe"
        tabIndex={-1}
        className="surface-overlay pointer-events-auto relative mt-[56px] flex h-[calc(100dvh-56px)] w-full flex-col overflow-hidden border border-edge shadow-2xl outline-none md:mt-16 md:h-[80vh] md:w-[min(1100px,96vw)] md:rounded-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline px-3 py-2 md:px-5 md:py-3">
          {/* Title only (owner, 2026-11-07: no slogan; bigger header). */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setRailOpen((shown) => !shown)}
              aria-pressed={railOpen}
              aria-label="Sessions"
              title="Sessions"
              className={cn(ICON_BUTTON, "md:hidden", railOpen && "surface-selected")}
            >
              <PanelLeft className="h-4 w-4" />
            </button>
            {/* Hidden sheets restart their animations when shown, so the
                quill and the flourish write once each time Scribe opens. */}
            <ScribeIcon play={1} className={cn("h-9 w-9", BRAND_ICON)} />
            <span className="flex flex-col">
              <span className={cn(styles.serif, "text-[27px] font-medium leading-none text-ink-heading")}>Scribe</span>
              <ScribeFlourish size="title" writeOnce className={cn("-mt-0.5", BRAND_ICON)} />
            </span>
          </div>
          <button
            type="button"
            onClick={closeSheet}
            aria-label="Close Scribe (Esc)"
            title="Close (Esc)"
            className={ICON_BUTTON}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              "surface-sunken w-full shrink-0 border-r border-hairline md:block md:w-[260px]",
              !railOpen && "hidden",
            )}
          >
            <ScribeSessionRail
              activeSessionId={activeSessionId}
              onSelect={(id) => {
                setActiveSession(id);
                setRailOpen(false);
              }}
              onNewSession={() => void startNewSession(null)}
              onDeleted={handleDeleted}
              busy={creating}
            />
          </div>
          <div className={cn("min-w-0 flex-1 flex-col md:flex", railOpen ? "hidden" : "flex")}>
            <ScribeConsent />
            <div className="min-h-0 flex-1">
              {/* Wait for the list so a Deep session isn't sent as Standard. */}
              {connections === null && !connectionsFailed ? (
                <ScribeNotice text="Loading…" />
              ) : activeSessionId ? (
                <ChatPanel
                  key={activeSessionId}
                  conversationId={activeSessionId}
                  surface="scribe"
                  onDeleteConversation={handleDeleteFromPanel}
                  onTitleChanged={() => bumpSessions()}
                />
              ) : (
                <ScribeNotice
                  text={
                    creating
                      ? "Starting a session…"
                      : sessionFailed
                        ? "Couldn't open your sessions. Check your connection, or start a new one."
                        : "No session yet."
                  }
                >
                  <button
                    type="button"
                    onClick={() => void startNewSession(null)}
                    disabled={creating}
                    className={PRIMARY_BUTTON}
                  >
                    New session
                  </button>
                </ScribeNotice>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ScribeNotice({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-sm text-ink-muted">{text}</p>
      {children}
    </div>
  );
}
