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
 *
 * Gateway-only (P6): with no Vercel AI Gateway connection the sheet shows the
 * setup card instead of a chat — never a fallback to another key.
 *
 * Mounted once by `ConditionalNotesLayout`, next to `ExtensionGlobalDialogs`.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { ScribeIcon } from "./ScribeIcon";
import { getSurfaceStyles } from "@/lib/design/system";
import { ChatPanel } from "@/components/content/ai/ChatPanel";
import {
  SCRIBE_SESSION_IDLE_MS,
  useScribeStore,
  type ScribeConnSummary,
} from "@/state/scribe-store";
import { ScribeSessionRail, fetchScribeSessions } from "./ScribeSessionRail";
import { ScribeSetupCard } from "./ScribeSetupCard";
import { findScribeGatewayConnection } from "./ScribeRungPicker";
import { toggleScribeSheet } from "./ScribeLauncher";

/** Below the chat's portaled menus (z-130) and above the notes nav (z-100). */
const SHEET_Z_INDEX = 115;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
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
  const [portalReady, setPortalReady] = useState(false);
  useEffect(() => {
    setPortalReady(typeof document !== "undefined");
  }, []);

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
      if (event.key === "Escape" && useScribeStore.getState().open) {
        closeSheet();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeSheet]);

  // ── Connections (gateway gate for the setup card + the rung picker) ──
  // Loaded on open and refreshed on window focus so a connection added in
  // Settings is picked up when the user comes back.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = () => {
      fetch("/api/ai/connections", { credentials: "include" })
        .then((r) => (r.ok ? r.json() : null))
        .then((body: { data?: { items?: ScribeConnSummary[] } } | null) => {
          if (cancelled) return;
          setConnections(body?.data?.items ?? []);
        })
        .catch(() => {
          if (!cancelled) setConnections([]);
        });
    };
    load();
    window.addEventListener("focus", load);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", load);
    };
  }, [open, setConnections]);

  const hasGateway = findScribeGatewayConnection(connections) !== null;

  // ── Session policy (P2): validate the active session once per open;
  // create one when there is none or it has gone idle. ──
  const validatedThisOpenRef = useRef(false);
  const ensuringRef = useRef(false);
  const [creating, setCreating] = useState(false);

  const startNewSession = useCallback(
    async (boundary: { idleHours: number | null; previousSessionId: string | null } | null) => {
      setCreating(true);
      try {
        const id = await createScribeSession();
        if (!id) return false;
        setActiveSession(id);
        setSessionBoundary(
          boundary && boundary.previousSessionId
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
    if (!hasGateway) return;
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
      } finally {
        ensuringRef.current = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, hasGateway, activeSessionId, setActiveSession, startNewSession]);

  // ── Focus the composer whenever the sheet (re)opens on a session ──
  useEffect(() => {
    if (!open || !activeSessionId || !hasGateway) return;
    const raf = requestAnimationFrame(() => {
      const composer = sheetRef.current?.querySelector<HTMLElement>(
        '[role="textbox"][contenteditable="true"]',
      );
      composer?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open, activeSessionId, hasGateway]);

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

  if (!portalReady || !open) return null;

  const glass = getSurfaceStyles("glass-2");

  return createPortal(
    <div
      className="fixed inset-0 flex items-start justify-center"
      style={{ zIndex: SHEET_Z_INDEX }}
    >
      {/* Backdrop — click closes; the tri-panel underneath stays put. */}
      <div
        aria-hidden
        onClick={closeSheet}
        className="absolute inset-0 bg-black/30 backdrop-blur-[2px]"
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="Scribe"
        className="relative mt-[64px] flex h-[80vh] max-h-[80vh] w-[min(1100px,96vw)] flex-col overflow-hidden rounded-2xl bg-white/95 dark:bg-[#161618]/95"
        style={{
          border: glass.border,
          boxShadow: glass.boxShadow,
          backdropFilter: glass.backdropFilter,
        }}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-black/10 px-4 py-2 dark:border-white/10">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gold-primary/15 text-gold-primary">
              <ScribeIcon className="h-3.5 w-3.5" />
            </span>
            <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">Scribe</span>
            <span className="text-[11px] text-gray-500 dark:text-gray-400">
              locate · land · delegate
            </span>
          </div>
          <button
            type="button"
            onClick={closeSheet}
            aria-label="Close Scribe (Esc)"
            title="Close (Esc)"
            className="rounded p-1 text-gray-400 hover:bg-black/[0.05] hover:text-gray-700 dark:hover:bg-white/10 dark:hover:text-gray-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <div className="w-[260px] shrink-0 border-r border-black/10 dark:border-white/10">
            <ScribeSessionRail
              activeSessionId={activeSessionId}
              onSelect={setActiveSession}
              onNewSession={() => void startNewSession(null)}
              onDeleted={handleDeleted}
              busy={creating || !hasGateway}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col">
            {connections === null ? (
              <div className="flex h-full items-center justify-center text-sm text-gray-400">
                Loading…
              </div>
            ) : !hasGateway ? (
              <ScribeSetupCard />
            ) : activeSessionId ? (
              <ChatPanel
                key={activeSessionId}
                conversationId={activeSessionId}
                surface="scribe"
                onDeleteConversation={handleDeleteFromPanel}
                onTitleChanged={() => bumpSessions()}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  {creating ? "Starting a session…" : "No session yet."}
                </p>
                <button
                  type="button"
                  onClick={() => void startNewSession(null)}
                  disabled={creating}
                  className="rounded-md border border-gold-primary/40 bg-gold-primary/10 px-3 py-1.5 text-sm font-medium text-gold-primary hover:bg-gold-primary/20 disabled:opacity-50"
                >
                  New session
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
