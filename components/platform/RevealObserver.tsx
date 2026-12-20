"use client";

import { useEffect } from "react";

/**
 * Fades `[data-reveal]` elements up as they enter the viewport. One observer
 * per page instead of a wrapper component per element, so the sections stay
 * server-rendered. Nothing is hidden until this runs (the CSS only hides
 * inside `.th-reveal-armed`), so no-JS and reduced-motion visitors see
 * everything immediately.
 */
export function RevealObserver() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.querySelector<HTMLElement>(".thinketh");
    if (!root || typeof IntersectionObserver === "undefined") return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          entry.target.classList.add("th-in");
          io.unobserve(entry.target);
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" },
    );
    root.querySelectorAll("[data-reveal]").forEach((el) => io.observe(el));
    root.classList.add("th-reveal-armed");
    return () => {
      io.disconnect();
      root.classList.remove("th-reveal-armed");
    };
  }, []);
  return null;
}
