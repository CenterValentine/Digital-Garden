"use client";

import { useEffect, useState } from "react";
import { OWN_LAYERS, OWN_PRESETS, type OwnKey, type OwnState } from "./data";
import { usePrefersReducedMotion } from "../use-reduced-motion";

/** Self-hosting the app means the database can't be ours (handoff §Ownership). */
function settle(next: OwnState): OwnState {
  return next.app === "self" && next.db === "ours" ? { ...next, db: "yours" } : next;
}

function optionFor(key: OwnKey, own: OwnState): { s: string; yours?: boolean } {
  const layer = OWN_LAYERS.find((l) => l.key === key)!;
  const opt = layer.opts.find((o) => o.id === own[key]) ?? layer.opts[0];
  // Attachments on "our storage" while you run the server = your server's disk.
  if (key === "files" && opt.id === "ours" && own.app === "self") return { s: "your own server", yours: true };
  return opt;
}

/**
 * "Where your garden lives is your call." A sentence whose five layers each
 * cycle on click, a meter counting the layers that are yours, and three
 * presets that cycle on their own until the visitor touches anything.
 */
export function Ownership() {
  const reduced = usePrefersReducedMotion();
  const [own, setOwn] = useState<OwnState>(OWN_PRESETS[0].v);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (touched || reduced) return;
    let i = 0;
    const timer = setInterval(() => {
      i = (i + 1) % OWN_PRESETS.length;
      setOwn(OWN_PRESETS[i].v);
    }, 3200);
    return () => clearInterval(timer);
  }, [touched, reduced]);

  const cycle = (key: OwnKey) => {
    setTouched(true);
    setOwn((cur) => {
      const ids = OWN_LAYERS.find((l) => l.key === key)!
        .opts.map((o) => o.id)
        .filter((id) => !(cur.app === "self" && key === "db" && id === "ours"));
      const next = ids[(ids.indexOf(cur[key]) + 1) % ids.length];
      return settle({ ...cur, [key]: next });
    });
  };

  const yours = OWN_LAYERS.filter((l) => optionFor(l.key, own).yours).length;
  const meterLabel = yours === 0 ? "We tend everything" : yours === OWN_LAYERS.length ? "Every layer is yours" : `${yours} of 5 layers are yours`;

  return (
    <div className="tl-own">
      <div className="tl-own-panel">
        <p className="tl-own-sentence">
          {OWN_LAYERS.map((layer, i) => {
            const opt = optionFor(layer.key, own);
            return (
              <span key={layer.key}>
                {i === 0 ? "" : " "}
                {layer.lead}{" "}
                <button
                  type="button"
                  className="tl-own-tok"
                  data-yours={opt.yours ? "true" : "false"}
                  data-addr={layer.key === "addr" ? "true" : undefined}
                  title="Change"
                  aria-label={`${opt.s} — change`}
                  onClick={() => cycle(layer.key)}
                >
                  {opt.s}
                </button>
                {i === OWN_LAYERS.length - 1 ? "." : ","}
              </span>
            );
          })}
        </p>
        <div className="tl-own-foot">
          <div className="tl-own-meter-wrap">
            <div className="tl-own-meter" aria-hidden="true">
              {OWN_LAYERS.map((l, i) => (
                <span key={l.key} data-on={i < yours ? "true" : "false"} />
              ))}
            </div>
            <span className="tl-own-meter-label" aria-live={touched ? "polite" : "off"}>
              {meterLabel}
            </span>
          </div>
          <div className="tl-own-presets">
            {OWN_PRESETS.map((p) => {
              const on = OWN_LAYERS.every((l) => p.v[l.key] === own[l.key]);
              return (
                <button
                  key={p.label}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setTouched(true);
                    setOwn(p.v);
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="tl-own-md">
        <span className="tl-own-md-tag">.md</span>
        <span>Whatever you choose, export to Markdown at any time, links intact.</span>
      </div>
    </div>
  );
}
