"use client";

import { useId, useState } from "react";
import type { FaqItem } from "./data";

/** One-open-at-a-time FAQ accordion (the first answer starts open). */
export function Faq({ items }: { items: readonly FaqItem[] }) {
  const [open, setOpen] = useState(0);
  const base = useId();
  return (
    <>
      {items.map((item, i) => {
        const isOpen = open === i;
        const panelId = `${base}-a${i}`;
        return (
          <div key={item.q} className="th-faq-item">
            <button type="button" className="th-faq-q" aria-expanded={isOpen} aria-controls={panelId} onClick={() => setOpen(isOpen ? -1 : i)}>
              <span>{item.q}</span>
              <span className="th-faq-sign" aria-hidden="true">
                {isOpen ? "−" : "+"}
              </span>
            </button>
            {isOpen ? (
              <p id={panelId} className="th-faq-a">
                {item.a}
              </p>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
