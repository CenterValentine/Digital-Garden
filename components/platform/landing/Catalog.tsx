"use client";

import { useEffect, useState } from "react";
import { CATALOG } from "./data";

/**
 * "Everything inside": eight ledger rows, one open at a time. Closed rows list
 * their features; clicking a feature opens the row and makes that card glow.
 * `#publish` (the nav's Publishing link) opens row 07 on arrival and on every
 * later hash change. The row lines draw in when RevealObserver marks the row
 * `.th-in` (CSS only).
 */
export function Catalog() {
  const [open, setOpen] = useState<number | null>(null);
  const [flash, setFlash] = useState<{ row: number; name: string; n: number } | null>(null);

  useEffect(() => {
    const onHash = () => {
      const i = CATALOG.findIndex((r) => r.id && `#${r.id}` === window.location.hash);
      if (i >= 0) setOpen(i);
    };
    // Defer the first read: setState inside the effect body would cascade a render.
    const first = setTimeout(onHash, 0);
    window.addEventListener("hashchange", onHash);
    return () => {
      clearTimeout(first);
      window.removeEventListener("hashchange", onHash);
    };
  }, []);

  return (
    <div className="tl-catalog">
      {CATALOG.map((row, i) => {
        const isOpen = open === i;
        const panelId = `tl-cat-${i}`;
        return (
          <div key={row.chapter} id={row.id} className="tl-ledger" data-reveal="">
            <span className="tl-ledger-draw" aria-hidden="true" />
            <div className="tl-ledger-row">
              <button
                type="button"
                className="tl-ledger-toggle"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpen(isOpen ? null : i)}
              >
                <span className="tl-ledger-chap">{row.chapter}</span>
                <span className="tl-ledger-title">{row.title}</span>
                <span className="tl-ledger-meta">
                  <span className="tl-ledger-count">{String(row.features.length).padStart(2, "0")}</span>
                  <span className="tl-ledger-plus" data-open={isOpen ? "true" : "false"} aria-hidden="true">
                    +
                  </span>
                </span>
              </button>
              <div className="tl-ledger-sub">
                {isOpen ? (
                  <p className="tl-ledger-summary">{row.summary}</p>
                ) : (
                  <div className="tl-ledger-feats">
                    {row.features.map(([name]) => (
                      <button
                        key={name}
                        type="button"
                        className="tl-feat"
                        onClick={() => {
                          setOpen(i);
                          setFlash((f) => ({ row: i, name, n: (f?.n ?? 0) + 1 }));
                        }}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {isOpen ? (
              <div className="tl-ledger-cards" id={panelId}>
                {row.features.map(([name, body]) => {
                  const glow = flash && flash.row === i && flash.name === name;
                  return (
                    <div key={glow ? `${name}-${flash.n}` : name} className="tl-feat-card" data-flash={glow ? "true" : undefined}>
                      <div className="tl-feat-name">{name}</div>
                      <p>{body}</p>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
