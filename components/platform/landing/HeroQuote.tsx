"use client";

import { useEffect, useRef, useState } from "react";
import { ALLEN_QUOTES } from "./data";
import { usePrefersReducedMotion } from "../use-reduced-motion";

const EVERY_MS = 8000;
const FADE_MS = 1200;

/**
 * The rotating James Allen caption under the hero tree. The first quote plays
 * once; after it, a shuffle bag so no quote repeats until all have shown.
 * Not aria-live: an announcement every eight seconds would talk over the page.
 * Reduced motion holds the first quote.
 */
export function HeroQuote() {
  const reduced = usePrefersReducedMotion();
  const [index, setIndex] = useState(0);
  const [shown, setShown] = useState(true);
  const bag = useRef<number[]>([]);
  const current = useRef(0);

  useEffect(() => {
    if (reduced) return;
    let swap: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      setShown(false);
      swap = setTimeout(() => {
        if (!bag.current.length) {
          const pool = ALLEN_QUOTES.map((_, i) => i).filter((i) => i !== 0 && i !== current.current);
          for (let i = pool.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [pool[i], pool[j]] = [pool[j], pool[i]];
          }
          bag.current = pool;
        }
        current.current = bag.current.shift() ?? 0;
        setIndex(current.current);
        setShown(true);
      }, FADE_MS);
    }, EVERY_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(swap);
    };
  }, [reduced]);

  return (
    <figcaption className="tl-quote" data-shown={shown ? "true" : "false"}>
      <span className="tl-quote-text">“{ALLEN_QUOTES[index]}”</span>
      <span className="tl-quote-cite">James Allen · As a Man Thinketh · 1903</span>
    </figcaption>
  );
}
