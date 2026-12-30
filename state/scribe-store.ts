/**
 * Scribe UI store (SCRIBE-PLAN P8 option A — the command sheet).
 *
 * Owns the sheet's open state, the active Scribe session, the launch
 * context (P9), and the reasoning-ladder rung (P6). Persisted: the rung,
 * the per-rung model override, and the active session id — everything
 * that should survive a reload. Transient: open/closed, the launch
 * context, streaming, the loaded connections, and the session-boundary
 * line (P2 says the boundary persists on the first message's metadata;
 * that lands in a later PR, so this PR keeps it in memory only).
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { ScribeRungId } from "@/lib/domain/ai/scribe/rungs";

export type { ScribeRungId };

/**
 * Idle gap after which opening the sheet starts a NEW session (P2 —
 * proposed 8 h, owner call in §8; PR 3 makes it a setting).
 */
export const SCRIBE_SESSION_IDLE_MS = 8 * 60 * 60 * 1000;

export interface ScribeLaunchContext {
  contentId: string;
  title: string;
}

/**
 * The slice of a Connection summary the Scribe surface needs — the same
 * shape `MakeAndModelPicker` reads from `GET /api/ai/connections`.
 */
export interface ScribeConnSummary {
  id: string;
  /** The connection's display name — `ConnectionView.label` on the wire (NOT `name`). */
  label: string;
  presetId: string | null;
  adapterKind: string;
  models: Array<{
    id: string;
    name?: string;
    contextWindow?: number;
    capabilities?: string[];
  }>;
}

export interface ScribeSessionBoundary {
  /** Why a new session was opened. */
  reason: "idle" | "first";
  /** Whole hours the previous session sat idle (idle reason only). */
  idleHours: number | null;
  previousSessionId: string | null;
}

interface ScribeUIState {
  open: boolean;
  activeSessionId: string | null;
  launchedFrom: ScribeLaunchContext | null;
  rungId: ScribeRungId;
  /** Per-rung model override (gateway model id, e.g. `anthropic/claude-opus-4`). */
  rungModelOverride: Partial<Record<ScribeRungId, string>>;
  /** True while a Scribe turn is streaming — drives the launcher badge. */
  scribeStreaming: boolean;
  /** `null` until the sheet has loaded the user's AI connections. */
  connections: ScribeConnSummary[] | null;
  /** Transient "New session · N h idle" line above the composer. */
  sessionBoundary: ScribeSessionBoundary | null;
  /** Bumped whenever the session list should refetch (create, title, turn end). */
  sessionsVersion: number;

  openSheet: () => void;
  closeSheet: () => void;
  toggleSheet: () => void;
  setActiveSession: (id: string | null) => void;
  setLaunchedFrom: (ctx: ScribeLaunchContext | null) => void;
  setRung: (rung: ScribeRungId) => void;
  setRungModelOverride: (rung: ScribeRungId, modelId: string | null) => void;
  setScribeStreaming: (streaming: boolean) => void;
  setConnections: (connections: ScribeConnSummary[] | null) => void;
  setSessionBoundary: (boundary: ScribeSessionBoundary | null) => void;
  bumpSessions: () => void;
}

export const useScribeStore = create<ScribeUIState>()(
  persist(
    (set) => ({
      open: false,
      activeSessionId: null,
      launchedFrom: null,
      rungId: "standard",
      rungModelOverride: {},
      scribeStreaming: false,
      connections: null,
      sessionBoundary: null,
      sessionsVersion: 0,

      openSheet: () => set({ open: true }),
      closeSheet: () => set({ open: false }),
      toggleSheet: () => set((s) => ({ open: !s.open })),
      setActiveSession: (id) =>
        set((s) =>
          s.activeSessionId === id
            ? {}
            : // A different session has no boundary line of its own yet.
              { activeSessionId: id, sessionBoundary: null },
        ),
      setLaunchedFrom: (ctx) => set({ launchedFrom: ctx }),
      setRung: (rung) => set({ rungId: rung }),
      setRungModelOverride: (rung, modelId) =>
        set((s) => {
          const next = { ...s.rungModelOverride };
          if (modelId) next[rung] = modelId;
          else delete next[rung];
          return { rungModelOverride: next };
        }),
      setScribeStreaming: (streaming) =>
        set((s) => (s.scribeStreaming === streaming ? {} : { scribeStreaming: streaming })),
      setConnections: (connections) => set({ connections }),
      setSessionBoundary: (boundary) => set({ sessionBoundary: boundary }),
      bumpSessions: () => set((s) => ({ sessionsVersion: s.sessionsVersion + 1 })),
    }),
    {
      name: "scribe-ui",
      version: 1,
      partialize: (state) => ({
        rungId: state.rungId,
        rungModelOverride: state.rungModelOverride,
        activeSessionId: state.activeSessionId,
      }),
    },
  ),
);

/** Sign-out: the next account here must not inherit this one's session or model choices. */
export function forgetScribeBrowserState(): void {
  useScribeStore.setState(useScribeStore.getInitialState(), true);
  useScribeStore.persist.clearStorage();
}
