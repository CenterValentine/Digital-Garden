"use client";

// One ref, and a content region remembers where the reader was.
//
//   const ref = useViewportMemory(contentId, "primary");
//   <div ref={ref} className="flex-1 overflow-auto">{contentElement}</div>
//
// WHY A CAPTURE-PHASE LISTENER AND NOT AN `onScroll` PROP
// Scroll events do not bubble. For most content types the element that really
// scrolls is NOT the wrapper we can attach to — `FolderViewer` delegates to
// `ListView` / `GalleryView` / `KanbanView` / `DashboardView`, each owning its
// own `overflow-auto` div, and `DataTableViewer` scrolls its own virtualized
// container. An `onScroll` on the wrapper would never fire for any of them.
// A capture-phase listener on the wrapper DOES observe descendant scrolls,
// which is what lets one ref cover every viewer without touching each one.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useContentAnchorStore } from "@/state/content-anchor-store";
import {
  findScrollableElement,
  isCollapseClamp,
  readViewport,
  recordViewport,
  resolveRestoreOffset,
  type ViewportRegion,
} from "./viewport-memory";

/**
 * Is a wiki-link anchor waiting to be honored for this content?
 *
 * An anchored link (`[[Note#annotation:…]]`, `[[Alma 32:21]]`) asks to open the
 * target AT a specific spot; the viewer takes that from `content-anchor-store`
 * and jumps there. An explicit "take me here" outranks a remembered offset
 * every time, so viewport restore must stand down rather than race it — our
 * restore retries for up to 20 frames and would otherwise win by arriving last.
 *
 * This PEEKS at `pending` and must never call `take()`: taking consumes the
 * anchor, and the viewer would then never receive it.
 */
function anchorPending(contentId: string): boolean {
  return Boolean(useContentAnchorStore.getState().pending[contentId]);
}

/**
 * How long, once the content is `ready`, a restore keeps waiting for the
 * container to grow tall enough. Long on purpose: a collaborative note's text
 * can land seconds after the editor binds (Cloud Run cold start after the
 * provider's idle eviction). The reader never waits on it — any input of
 * theirs ends the wait at once (USER_INPUT_EVENTS).
 */
const RESTORE_WAIT_MS = 5_000;

/** The reader taking over: a deliberate move always outranks a remembered one. */
const USER_INPUT_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/**
 * Remember and restore one scroll region of a document.
 *
 * `ready` — the caller's statement that the container now holds THIS
 * document's content. Defaults to true, which is right whenever the container
 * is only ever rendered with its own content. A container REUSED across
 * documents must pass it: the note editor keeps showing the previous note
 * until the new note's Y.Doc binds, and restoring (or recording) during that
 * window applies one note's offset to another note's text.
 *
 * `restoreKey` — re-run the restore when this identity changes even though
 * `contentId` did not: content rebuilt in place for the SAME document. Pass
 * the TipTap editor instance, which is recreated when the collaboration
 * provider sleeps or wakes (#319). Leave unset where only `contentId` changes
 * bring new content.
 *
 * Returns a CALLBACK ref. A ref object would not do: when the element mounts
 * after `contentId` changed (the pane draws a skeleton first, then the real
 * container), effects keyed on `contentId` have already run against `null`
 * and never re-run — the region then neither recorded nor restored.
 */
export function useViewportMemory(
  contentId: string | null | undefined,
  region: ViewportRegion,
  options: { enabled?: boolean; ready?: boolean; restoreKey?: unknown } = {}
) {
  const enabled = options.enabled ?? true;
  const ready = options.ready ?? true;
  const restoreKey = options.restoreKey;
  const [root, setRoot] = useState<HTMLDivElement | null>(null);

  // The document scroll events are recorded FOR, or null while not recording.
  // Read by the listener at event time instead of captured in its closure:
  // a closure is only swapped by a passive effect, which can run AFTER the
  // browser dispatches the scroll event that swapping the content provokes —
  // that event then wrote the new content's offset (often 0) over the OLD
  // document's position. Nulled in a layout effect, which always lands first.
  const recordingForRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    recordingForRef.current = null;
  }, [contentId, region, enabled, ready, restoreKey]);

  useEffect(() => {
    if (!root || !enabled) return;
    const handleScroll = (event: Event) => {
      const id = recordingForRef.current;
      if (!id) return;
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      // Content collapsed under the reader (an in-place rebuild): the browser's
      // clamp is not a position worth remembering. See `isCollapseClamp`.
      if (
        isCollapseClamp(
          readViewport(id, region),
          target.scrollTop,
          target.scrollHeight,
          target.clientHeight
        )
      ) {
        return;
      }
      recordViewport(id, region, target.scrollTop);
    };
    root.addEventListener("scroll", handleScroll, true);
    return () => root.removeEventListener("scroll", handleScroll, true);
  }, [root, region, enabled]);

  useEffect(() => {
    if (!root || !contentId || !enabled || !ready) return;

    // Start recording for this document on the NEXT frame: browsers dispatch
    // a programmatic scroll's event before running animation-frame callbacks,
    // so our own restore assignment is never recorded back.
    let enableRaf = 0;
    const startRecording = () => {
      enableRaf = requestAnimationFrame(() => {
        recordingForRef.current = contentId;
      });
    };

    // An anchored link owns this open — no restore; record from here on.
    if (anchorPending(contentId)) {
      startRecording();
      return () => cancelAnimationFrame(enableRaf);
    }

    const saved = readViewport(contentId, region);
    const hasSaved = saved !== undefined && saved > 0;
    const deadline = performance.now() + RESTORE_WAIT_MS;
    let raf = 0;
    let done = false;

    const detachInput = () => {
      for (const type of USER_INPUT_EVENTS) {
        root.removeEventListener(type, finish, true);
      }
    };
    function finish() {
      if (done) return;
      done = true;
      cancelAnimationFrame(raf);
      detachInput();
      startRecording();
    }
    for (const type of USER_INPUT_EVENTS) {
      root.addEventListener(type, finish, { capture: true, passive: true });
    }

    // Content arrives late in ordinary cases — a Y.Doc's text after binding, a
    // folder view's children, a virtualized table's measured rows — so keep
    // re-measuring until the remembered offset fits or the wait runs out.
    const attempt = () => {
      if (done) return;
      const scroller = findScrollableElement(root);
      const offset = scroller
        ? resolveRestoreOffset(saved, scroller.scrollHeight, scroller.clientHeight)
        : null;
      // Apply partial progress as it comes (a clamp toward the end while the
      // rest is still loading), but only stop early on an exact restore.
      if (scroller && offset !== null) scroller.scrollTop = offset;
      if (hasSaved && offset === saved) {
        finish();
        return;
      }
      if (hasSaved && performance.now() < deadline) {
        raf = requestAnimationFrame(attempt);
        return;
      }
      // Nothing remembered (or it never fit): the top. Deliberately not gated
      // on `scrollTop === 0` — a container reused across documents still
      // carries the previous document's offset.
      if (scroller && offset === null) scroller.scrollTop = 0;
      finish();
    };

    raf = requestAnimationFrame(attempt);

    return () => {
      // Torn down (new document, rebuild, not ready, unmount): stop without
      // starting to record — the next run decides when recording resumes.
      done = true;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(enableRaf);
      detachInput();
    };
    // `restoreKey` is read only as a trigger: a new identity means the content
    // was rebuilt in place and needs the remembered offset again (#319).
  }, [root, contentId, region, enabled, ready, restoreKey]);

  return setRoot;
}
