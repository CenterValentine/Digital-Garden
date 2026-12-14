"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * True once the element's top has crossed `fraction` of the viewport height
 * (the prototype's "starts when scrolled into view"), and stays true. Each
 * timed demo on the landing waits for this, so it plays where it is seen
 * instead of finishing off-screen.
 */
export function useSeenOnce<T extends Element>(fraction = 0.75): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") {
      const t = setTimeout(() => setSeen(true), 0);
      return () => clearTimeout(t);
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          io.disconnect();
        }
      },
      { rootMargin: `0px 0px -${Math.round((1 - fraction) * 100)}% 0px` },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [fraction, seen]);
  return [ref, seen];
}

const noopSubscribe = () => () => {};

/** False during the server render and hydration, true after. Pure — no effect. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}
