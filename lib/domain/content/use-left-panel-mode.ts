"use client";

import { useSyncExternalStore } from "react";
import { useIsMobileLayout } from "@/components/common/useViewport";
import { useLeftPanelCollapseStore } from "@/state/left-panel-collapse-store";
import { getUrlArrivalSnapshot } from "./url-arrival";
import { resolveLeftPanelMode, type PanelMode } from "./left-panel-mode";

const subscribeNever = (): (() => void) => () => {};

/**
 * What the left pane should DRAW right now. Every surface that shows, sizes or
 * labels the pane reads this — never the stored `mode` — so they cannot
 * disagree. (Explicit writes still go through `useLeftPanelCollapseStore`.)
 */
export function useLeftPanelMode(): PanelMode {
  const mode = useLeftPanelCollapseStore((state) => state.mode);
  const settled = useLeftPanelCollapseStore((state) => state.settled);
  // Server snapshot `false`: server HTML and first client render agree, then
  // React corrects before paint (same shape as useIsMobile).
  const urlArrival = useSyncExternalStore(subscribeNever, getUrlArrivalSnapshot, () => false);
  const mobileLayout = useIsMobileLayout();
  return resolveLeftPanelMode({ mode, settled, urlArrival, mobileLayout });
}
