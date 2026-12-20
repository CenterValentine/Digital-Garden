"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/** The hero's "···" after the model marks: a one-link popover to /models. */
export function MoreModels() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <span ref={box} className="tl-more">
      <button
        type="button"
        className="tl-more-btn"
        aria-label="More AI models"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
      >
        ···
      </button>
      {open ? (
        <span className="tl-more-pop">
          <Link href="/models">
            View all supported models <span className="tl-coral">→</span>
          </Link>
        </span>
      ) : null}
    </span>
  );
}
