/**
 * HarvestCalendar — the chart's seasonal calendar at half-month resolution.
 * Featured trees (the "Trees" section) are drawn in the accent.
 */

import { HARVEST, MONTHS } from "./orchard-data";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const half = (i: number) => `${i % 2 ? "late" : "early"} ${MONTH_NAMES[i >> 1]}`;

/** "early July to late August; early October" — the screen-reader version. */
function describe(halves: number[]): string {
  const sorted = [...halves].sort((a, b) => a - b);
  const runs: [number, number][] = [];
  for (const h of sorted) {
    const last = runs[runs.length - 1];
    if (last && h === last[1] + 1) last[1] = h;
    else runs.push([h, h]);
  }
  return runs
    .map(([a, b]) => (a === b ? half(a) : `${half(a)} to ${half(b)}`))
    .join("; ");
}

export function HarvestCalendar() {
  return (
    <div className="orc-cal">
      <div className="orc-cal-row orc-cal-head" aria-hidden="true">
        <span className="orc-cal-crop" />
        <span className="orc-cal-track">
          {MONTHS.map((m, i) => (
            <span key={i} className="orc-cal-month">{m}</span>
          ))}
        </span>
      </div>
      <ul className="orc-cal-body">
        {HARVEST.map((row) => {
          const on = new Set(row.halves);
          return (
            <li key={row.crop} className={`orc-cal-row${row.featured ? " is-featured" : ""}`}>
              <span className="orc-cal-crop">{row.crop}</span>
              <span className="orc-cal-track" role="img" aria-label={`${row.crop}: ${describe(row.halves)}`}>
                {Array.from({ length: 24 }, (_, i) => (
                  <i key={i} className={on.has(i) ? "on" : undefined} />
                ))}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
