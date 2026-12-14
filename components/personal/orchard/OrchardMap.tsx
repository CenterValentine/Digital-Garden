"use client";

/**
 * OrchardMap — the planting chart as a clickable grid. Rows and columns match
 * the "Current Orchard" tab (rows 1–9, columns A–K), with the windbreak at the
 * head, the grape line and the cottonwood line down either side, and the
 * hedge at the foot. Selecting a basin shows its tree, guild and berm.
 */

import { useState } from "react";
import {
  MAP_COLUMNS,
  ROLE_INFO,
  STATIONS,
  WINDBREAK,
  type Station,
  type StationKind,
} from "./orchard-data";

const ROWS = [-2, -1, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const BY_CELL = new Map(STATIONS.map((s) => [`${s.row}:${s.col}`, s]));
const BY_ID = new Map(STATIONS.map((s) => [s.id, s]));

const KIND_LABEL: Record<StationKind, string> = {
  fruit: "Fruit tree",
  mesquite: "Mesquite · support row",
  lost: "Open basin · tree lost, guild growing",
  garden: "Vegetable basin",
  edge: "Edge planting",
};

const LEGEND: { kind: string; label: string }[] = [
  { kind: "fruit", label: "Fruit tree" },
  { kind: "mesquite", label: "Mesquite" },
  { kind: "lost", label: "Open basin" },
  { kind: "garden", label: "Vegetables" },
  { kind: "edge", label: "Edge tree / vine" },
  { kind: "windbreak", label: "Windbreak" },
];

function placeLabel(s: Station): string {
  if (s.kind !== "edge") return `Basin ${s.id}`;
  if (s.row === 9) return `Hedge · ${s.id}`;
  if (s.col === 12) return "Cottonwood line";
  if (s.col === 0) return "Grape line";
  return "By the windbreak";
}

export function OrchardMap() {
  const [selectedId, setSelectedId] = useState("8G");
  const selected = BY_ID.get(selectedId) ?? STATIONS[0];

  return (
    <div className="orc-map-wrap">
      <div>
        <div
          className="orc-map"
          style={{ gridTemplateColumns: `22px repeat(${MAP_COLUMNS.length}, minmax(0, 1fr))` }}
        >
          <span />
          {MAP_COLUMNS.map((c, i) => (
            <span key={i} className="orc-map-colhead">{c}</span>
          ))}

          {ROWS.flatMap((row) => [
            <span key={`r${row}`} className="orc-map-rowhead">{row > 0 ? row : ""}</span>,
            ...MAP_COLUMNS.map((_, c) => {
              const s = BY_CELL.get(`${row}:${c}`);
              if (s) {
                const on = s.id === selected.id;
                return (
                  <button
                    key={`${row}:${c}`}
                    type="button"
                    className={`orc-cell orc-cell--${s.kind}${on ? " is-on" : ""}`}
                    aria-pressed={on}
                    aria-label={`${placeLabel(s)}: ${s.tree}`}
                    title={`${s.kind === "edge" ? "" : `${s.id} · `}${s.tree}`}
                    onClick={() => setSelectedId(s.id)}
                  >
                    <span className="orc-glyph" />
                  </button>
                );
              }
              // The windbreak runs along the head of the chart.
              if (row === -2 && c >= 3) {
                return (
                  <span key={`${row}:${c}`} className="orc-cell orc-cell--windbreak" aria-hidden="true">
                    <span className="orc-glyph" />
                  </span>
                );
              }
              return (
                <span key={`${row}:${c}`} className="orc-cell orc-cell--empty" aria-hidden="true">
                  {row >= 1 && row <= 8 && c >= 1 && c <= 11 && <span className="orc-glyph" />}
                </span>
              );
            }),
          ])}
        </div>

        <ul className="orc-legend">
          {LEGEND.map((l) => (
            <li key={l.kind}>
              <span className={`orc-cell orc-cell--${l.kind} orc-legend-glyph`} aria-hidden="true">
                <span className="orc-glyph" />
              </span>
              {l.label}
            </li>
          ))}
        </ul>
        <p className="orc-map-key">
          Windbreak: {WINDBREAK.join(" · ")}. The hedge at the foot is mostly pomegranates.
        </p>
      </div>

      <div className="orc-detail" aria-live="polite">
        <span className="orc-detail-where">{placeLabel(selected)}</span>
        <h3>{selected.tree}</h3>
        {selected.binomial && <span className="orc-binomial">{selected.binomial}</span>}
        <span className="orc-detail-kind">{KIND_LABEL[selected.kind]}</span>
        {selected.note && <p className="orc-detail-note">{selected.note}</p>}

        {selected.guild.length > 0 && (
          <>
            <span className="orc-k">{selected.kind === "edge" ? "Growing with it" : "In the basin"}</span>
            <ul className="orc-detail-list">
              {selected.guild.map((g) => (
                <li key={g.name}>
                  {g.name}
                  {g.roles?.map((r) => (
                    <span key={r} className="orc-chip">{ROLE_INFO[r].short}</span>
                  ))}
                </li>
              ))}
            </ul>
          </>
        )}

        {selected.berm.length > 0 && (
          <>
            <span className="orc-k">On the berm</span>
            <p className="orc-detail-berm">{[...new Set(selected.berm)].join(" · ")}</p>
          </>
        )}

        {selected.guild.length === 0 && selected.berm.length === 0 && !selected.note && (
          <p className="orc-detail-note">Nothing else recorded here yet.</p>
        )}
      </div>
    </div>
  );
}
