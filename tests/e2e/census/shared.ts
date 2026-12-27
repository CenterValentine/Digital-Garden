/**
 * Shared by the census spec, the fixture script and the diff script: the file
 * format, the measurements and the one definition of "passes".
 *
 * Standard (docs/notes-feature/work-tracking/THEMES-PLAN.md → Contrast standard):
 *   - WCAG 2.2: 4.5:1 for ALL text, no large-text exemption.
 *   - APCA floor: |Lc| ≥ 45 for content text, ≥ 30 for fine print
 *     (placeholders). Lc 75 for prose is advisory only and never gates.
 *   - Disabled controls are recorded but exempt (WCAG allows it).
 */
import { resolve } from "node:path";
import { PALETTE_IDS } from "@/lib/design/palettes";
import {
  APCA_CONTENT_MIN,
  APCA_FINE_MIN,
  WCAG_TEXT_MIN,
  apcaLc,
  wcagRatio,
} from "@/lib/design/palettes/contrast";

// One definition of "readable", shared with the palette gate.
export { APCA_CONTENT_MIN, APCA_FINE_MIN, WCAG_TEXT_MIN, apcaLc, wcagRatio };

/** Bump when the fixture content in scripts/census-fixture.ts changes. */
export const FIXTURE_VERSION = 1;
/** Bump when the record shape or key scheme changes. */
export const CENSUS_FORMAT = 1;

export const CENSUS_SESSION_FILE = resolve(process.cwd(), ".local/census/session.json");
export const CENSUS_BASELINE_DIR = resolve(process.cwd(), "tests/e2e/census/baseline");
export const CENSUS_OUTPUT_DIR = resolve(process.cwd(), "test-results/census");

/**
 * The look a run measures: `CENSUS_PALETTE=<palette id>`. Empty means the app's
 * own default (Classic), which is what every baseline records. A run under any
 * other look is an AUDIT (`census-diff --expect=audit`): it is judged on its own
 * and can never become a baseline.
 */
export function censusPalette(): string {
  const id = (process.env.CENSUS_PALETTE ?? "").trim();
  if (id && !PALETTE_IDS.includes(id)) {
    throw new Error(`CENSUS_PALETTE="${id}" is not a palette (known: ${PALETTE_IDS.join(", ")})`);
  }
  return id;
}

export interface CensusSession {
  fixtureVersion: number;
  token: string;
  userId: string;
  folderId: string;
  noteId: string;
  secondNoteId: string;
}

export const CENSUS_MODES = ["light", "dark"] as const;

/** What the fixture writes: one isolated user per signed-in state per mode, plus "warm-up". */
export interface CensusFixture {
  fixtureVersion: number;
  users: Record<string, CensusSession>;
}

export const censusUserKey = (mode: string, state: string) => `${mode}:${state}`;

export interface CensusEntry {
  text: string;
  fg: string;
  bg: string;
  ratio: number;
  lc: number;
  px: number;
  weight: number;
  flags: string[];
}

export interface CensusState {
  /** Set when the state could not be captured; the diff fails on it. */
  error?: string;
  /** axe violations by rule id → node count (ratcheted: may only go down). */
  axe: Record<string, number>;
  entries: Record<string, CensusEntry>;
}

export interface CensusFile {
  format: number;
  fixtureVersion: number;
  mode: "light" | "dark";
  states: Record<string, CensusState>;
}

export type EntryStatus = "pass" | "fail" | "unmeasurable" | "exempt";

const hex = (rgb: [number, number, number]) =>
  "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");

export function measure(raw: {
  text: string;
  fg: [number, number, number];
  bg: [number, number, number];
  px: number;
  weight: number;
  flags: string[];
}): CensusEntry {
  return {
    text: raw.text,
    fg: hex(raw.fg),
    bg: hex(raw.bg),
    // Floored, not rounded: 4.4977 is 4.49 and fails (as in axe and the WCAG wording).
    ratio: Math.floor(wcagRatio(raw.fg, raw.bg) * 100) / 100,
    lc: Math.round(apcaLc(raw.fg, raw.bg) * 10) / 10,
    px: raw.px,
    weight: raw.weight,
    flags: raw.flags,
  };
}

export function statusOf(e: CensusEntry): EntryStatus {
  if (e.flags.some((f) => f.startsWith("unmeasurable:"))) return "unmeasurable";
  if (e.flags.includes("disabled")) return "exempt";
  const lcMin = e.flags.includes("placeholder") ? APCA_FINE_MIN : APCA_CONTENT_MIN;
  return e.ratio >= WCAG_TEXT_MIN && Math.abs(e.lc) >= lcMin ? "pass" : "fail";
}

/** True when `next` reads at least as well as `prev` on both scales. */
export function notWorse(prev: CensusEntry, next: CensusEntry): boolean {
  return next.ratio >= prev.ratio && Math.abs(next.lc) >= Math.abs(prev.lc);
}

/**
 * Per-channel slack for `sampled` entries (backgrounds read from pixels).
 * Blur and gradient rasterization differ by a unit or two between GPUs and
 * between macOS and Linux; a real color change moves channels much further.
 */
export const SAMPLE_TOLERANCE = 6;

const channels = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (a: string, b: string, tol: number) => {
  const x = channels(a);
  const y = channels(b);
  return x.every((v, i) => Math.abs(v - y[i]) <= tol);
};

/** The visual identity of an entry, ignoring the sample text. */
export function sameLook(a: CensusEntry, b: CensusEntry): boolean {
  if (a.px !== b.px || a.weight !== b.weight || a.flags.join() !== b.flags.join()) return false;
  if (a.flags.includes("sampled")) {
    return near(a.fg, b.fg, SAMPLE_TOLERANCE) && near(a.bg, b.bg, SAMPLE_TOLERANCE);
  }
  return a.fg === b.fg && a.bg === b.bg;
}

/** Same states, keys, errors and axe counts, and every entry `sameLook`. */
export function sameCensus(a: CensusFile, b: CensusFile): boolean {
  if (a.format !== b.format || a.fixtureVersion !== b.fixtureVersion) return false;
  const names = Object.keys(a.states);
  if (names.join() !== Object.keys(b.states).join()) return false;
  return names.every((n) => {
    const x = a.states[n];
    const y = b.states[n];
    if ((x.error ?? "") !== (y.error ?? "")) return false;
    if (JSON.stringify(x.axe) !== JSON.stringify(y.axe)) return false;
    const keys = Object.keys(x.entries);
    if (keys.join() !== Object.keys(y.entries).join()) return false;
    return keys.every((k) => sameLook(x.entries[k], y.entries[k]));
  });
}

/**
 * Write-side churn control: where the new run only wobbled within tolerance,
 * keep the previous baseline's entry, so `census:update` diffs show real
 * changes only.
 */
export function keepUnchanged(next: CensusFile, prev: CensusFile | null): CensusFile {
  if (!prev) return next;
  for (const [name, st] of Object.entries(next.states)) {
    const old = prev.states[name];
    if (!old) continue;
    for (const [key, e] of Object.entries(st.entries)) {
      const was = old.entries[key];
      if (was && sameLook(was, e)) st.entries[key] = was;
    }
  }
  return next;
}
