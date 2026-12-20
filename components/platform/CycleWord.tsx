"use client";

import { useEffect, useState } from "react";
import { usePrefersReducedMotion } from "./use-reduced-motion";

const HOLD_MS = 3200;
const FADE_MS = 500;

/**
 * Cycles through words with a short blur/fade (About's "a living part of
 * {you. | your vision. | your team.}"). Reduced motion holds the first word.
 */
export function CycleWord({ words }: { words: readonly string[] }) {
  const reduced = usePrefersReducedMotion();
  const [index, setIndex] = useState(0);
  const [out, setOut] = useState(false);

  useEffect(() => {
    if (reduced || words.length < 2) return;
    let fade: ReturnType<typeof setTimeout> | undefined;
    const tick = setInterval(() => {
      setOut(true);
      fade = setTimeout(() => {
        setIndex((i) => (i + 1) % words.length);
        setOut(false);
      }, FADE_MS);
    }, HOLD_MS);
    return () => {
      clearInterval(tick);
      if (fade) clearTimeout(fade);
    };
  }, [reduced, words.length]);

  return (
    <span
      style={{
        display: "inline-block",
        opacity: out ? 0 : 1,
        transform: out ? "translateY(.12em)" : "none",
        filter: out ? "blur(4px)" : "none",
        transition: `opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease, filter ${FADE_MS}ms ease`,
      }}
    >
      {reduced ? words[0] : words[index]}
    </span>
  );
}
