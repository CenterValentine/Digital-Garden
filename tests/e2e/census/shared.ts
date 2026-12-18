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
import { APCAcontrast, sRGBtoY } from "apca-w3";

/** Bump when the fixture content in scripts/census-fixture.ts changes. */
export const FIXTURE_VERSION = 1;
/** Bump when the record shape or key scheme changes. */
export const CENSUS_FORMAT = 1;

export const CENSUS_SESSION_FILE = resolve(process.cwd(), ".local/census/session.json");
export const CENSUS_BASELINE_DIR = resolve(process.cwd(), "tests/e2e/census/baseline");
export const CENSUS_OUTPUT_DIR = resolve(process.cwd(), "test-results/census");

export const WCAG_TEXT_MIN = 4.5;
export const APCA_CONTENT_MIN = 45;
export const APCA_FINE_MIN = 30;

export interface CensusSession {
  fixtureVersion: number;
  token: string;
  userId: string;
  folderId: string;
  noteId: string;
  secondNoteId: string;
}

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

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function wcagRatio(fg: [number, number, number], bg: [number, number, number]): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function apcaLc(fg: [number, number, number], bg: [number, number, number]): number {
  return Number(APCAcontrast(sRGBtoY(fg), sRGBtoY(bg)));
}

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
    ratio: Math.round(wcagRatio(raw.fg, raw.bg) * 100) / 100,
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

/** The visual identity of an entry, ignoring the sample text. */
export function sameLook(a: CensusEntry, b: CensusEntry): boolean {
  return (
    a.fg === b.fg &&
    a.bg === b.bg &&
    a.px === b.px &&
    a.weight === b.weight &&
    a.flags.join() === b.flags.join()
  );
}
