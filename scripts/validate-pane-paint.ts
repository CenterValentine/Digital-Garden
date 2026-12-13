/**
 * pane:paint:check — the pane never sits on a loading skeleton once its load
 * has settled (lib/domain/content/pane-paint.ts + tab-payload-cache.ts).
 *
 * Prod 2026-12-09: switching between tabs could leave one stuck on the
 * skeleton forever. Repro: A → B → A, type in B (the save drops B's cached
 * payload), A → B → A. The render-time warm paint was gated on a marker
 * (`warmAppliedFor`) that is never cleared when the pane leaves a document, so
 * after a cold load of B it still named A: render skipped the paint, the load
 * effect skipped it, the revalidation declined (collaborative / unchanged
 * hash), and nothing was left to clear the skeleton.
 *
 * HOW THIS CHECKS IT
 * A model of MainPanelContent's load cascade — render-time warm paint, the
 * load effect (warm facts, cold isLoading, cancellation on switch), the
 * network result (cache write, revalidation policy) — built from the REAL
 * decision functions and the REAL cache module, with a controllable clock.
 * Every sequence of up to DEPTH actions (switch to A/B/C, finish the pending
 * load, save the open note, let 6 minutes pass) is replayed for collaborative
 * and plain notes; after every action with no load pending, the pane must not
 * be showing the skeleton.
 *
 * Plus source pins: MainPanelContent must route these decisions through
 * pane-paint.ts and never compare `warmAppliedFor` itself.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  effectAppliesWarmFacts,
  isTempContentId,
  needsRenderWarmPaint,
  showsLoadingSkeleton,
} from "../lib/domain/content/pane-paint";
import {
  cacheTabPayload,
  clearTabPayloadCache,
  invalidateTabPayload,
  maxPaintAgeMs,
  readTabPayload,
  shouldApplyRevalidation,
  TAB_PAYLOAD_MAX_AGE_MS,
  TAB_PAYLOAD_NON_NOTE_MAX_AGE_MS,
} from "../lib/domain/content/tab-payload-cache";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
}

// ─── Controllable clock (the cache ages entries by Date.now) ─────────────
let clock = 1_800_000_000_000;
Date.now = () => clock;

// ─── The model ───────────────────────────────────────────────────────────

type Action = "A" | "B" | "C" | "finish" | "save" | "wait";
const ACTIONS: Action[] = ["A", "B", "C", "finish", "save", "wait"];

type Payload = { id: string; contentType: "note" };

class PaneModel {
  selected: string | null = null;
  contentTypeFor: string | null = null;
  warmAppliedFor: string | null = null;
  isLoading = false;
  /** The current effect run's in-flight GET, if any (earlier runs were cancelled). */
  pending: { id: string; warmHash: string | null; warmUpdatedAt: string | null; warm: boolean } | null =
    null;
  /** Server-side version per note; a save bumps it. */
  version: Record<string, number> = { A: 0, B: 0, C: 0 };

  constructor(readonly collaborative: boolean) {}

  hash(id: string) {
    return `${id}@${this.version[id]}`;
  }

  /** MainPanelContent's render-time warm paint (runs on every render). */
  private render(): void {
    if (
      needsRenderWarmPaint({
        selectedId: this.selected,
        isPageTemplateTab: false,
        contentTypeFor: this.contentTypeFor,
        warmAppliedFor: this.warmAppliedFor,
      })
    ) {
      const warm = readTabPayload<Payload>(this.selected);
      if (warm) {
        const markerChanged = this.warmAppliedFor !== this.selected;
        this.warmAppliedFor = this.selected;
        this.contentTypeFor = this.selected; // applyContentFacts stamps it
        // `warmAppliedFor` is a dep of the load effect: a change re-runs it.
        if (markerChanged) this.runEffect();
      }
    }
  }

  /** The load effect for the current selection (cancels any earlier run). */
  private runEffect(): void {
    const id = this.selected;
    this.pending = null; // cleanup: the previous run is cancelled
    if (!id) return;
    const warm = readTabPayload<Payload>(id);
    if (warm && effectAppliesWarmFacts({ selectedId: id, warmAppliedFor: this.warmAppliedFor })) {
      this.contentTypeFor = id;
    }
    if (!warm) this.isLoading = true;
    this.pending = {
      id,
      warm: Boolean(warm),
      warmHash: warm?.bodyHash ?? null,
      warmUpdatedAt: warm?.updatedAt ?? null,
    };
  }

  select(id: string): void {
    if (id === this.selected) return;
    this.selected = id;
    // One commit: render (may warm-paint and bump the marker), then the
    // effect for the new id. If render already re-ran the effect via the
    // marker, it ran for this same id — running it again is equivalent.
    const before = this.pending;
    this.render();
    if (this.pending === before || this.pending?.id !== id) this.runEffect();
  }

  finish(): void {
    const run = this.pending;
    if (!run) return;
    this.pending = null;
    const freshHash = this.hash(run.id);
    const freshUpdatedAt = `t${this.version[run.id]}`;
    cacheTabPayload(run.id, { id: run.id, contentType: "note" } satisfies Payload, {
      bodyHash: freshHash,
      updatedAt: freshUpdatedAt,
    });
    const apply = run.warm
      ? shouldApplyRevalidation({
          cachedBodyHash: run.warmHash,
          freshBodyHash: freshHash,
          cachedUpdatedAt: run.warmUpdatedAt,
          freshUpdatedAt,
          editorIsDirty: false,
          isCollaborative: this.collaborative,
        })
      : true;
    if (apply) this.contentTypeFor = run.id;
    this.isLoading = false; // finally { if (!cancelled) setIsLoading(false) }
    this.render();
  }

  /** A completed save of the open note: server moves, its cache entry drops. */
  save(): void {
    if (!this.selected || this.skeleton()) return; // nothing on screen to edit
    this.version[this.selected] += 1;
    invalidateTabPayload(this.selected);
  }

  wait(): void {
    clock += TAB_PAYLOAD_MAX_AGE_MS + 60_000;
    this.render();
  }

  skeleton(): boolean {
    return showsLoadingSkeleton({
      selectedId: this.selected,
      isLoading: this.isLoading,
      error: null,
      contentTypeFor: this.contentTypeFor,
    });
  }

  do(action: Action): void {
    if (action === "finish") this.finish();
    else if (action === "save") this.save();
    else if (action === "wait") this.wait();
    else this.select(action);
  }
}

/** Fresh pane with A open and loaded — the cold page after SSR. */
function freshPane(collaborative: boolean): PaneModel {
  clearTabPayloadCache();
  clock = 1_800_000_000_000;
  const pane = new PaneModel(collaborative);
  pane.select("A");
  pane.finish();
  return pane;
}

/** Replay a sequence; return the first step that left a settled skeleton. */
function stuckAt(collaborative: boolean, seq: readonly Action[]): number {
  const pane = freshPane(collaborative);
  for (let i = 0; i < seq.length; i += 1) {
    pane.do(seq[i]);
    if (!pane.pending && pane.skeleton()) return i;
  }
  // Let any last load land: it must settle too.
  pane.finish();
  return pane.skeleton() ? seq.length : -1;
}

// ─── 1. The reported repro ───────────────────────────────────────────────
console.log("\nThe reported repro (A → B → A, save B, A → B → A)");
const repro: Action[] = ["B", "finish", "A", "finish", "B", "finish", "save", "A", "finish", "B", "finish", "A", "finish"];
for (const collaborative of [true, false]) {
  const at = stuckAt(collaborative, repro);
  check(
    `${collaborative ? "collaborative" : "plain"} note: A paints after the save-induced cold load of B`,
    at === -1,
    `stuck after step ${at} (${repro.slice(0, at + 1).join(" ")})`,
  );
}

// The third-tab shape the owner also hit: a never-edited tab, no save at all.
const thirdTab: Action[] = ["B", "finish", "A", "C", "finish", "A"];
check(
  "untouched third tab: A → (B) → A → C (cold) → A paints",
  stuckAt(true, thirdTab) === -1,
);

// ─── 2. Exhaustive: every sequence up to DEPTH actions ───────────────────
const DEPTH = 7;
console.log(`\nEvery sequence of up to ${DEPTH} actions over {${ACTIONS.join(", ")}}`);
for (const collaborative of [true, false]) {
  let explored = 0;
  let firstFailure: Action[] | null = null;
  const seq: Action[] = [];
  const walk = (depth: number) => {
    if (firstFailure) return;
    explored += 1;
    if (stuckAt(collaborative, seq) !== -1) {
      firstFailure = [...seq];
      return;
    }
    if (depth === DEPTH) return;
    for (const action of ACTIONS) {
      seq.push(action);
      walk(depth + 1);
      seq.pop();
    }
  };
  walk(0);
  check(
    `${collaborative ? "collaborative" : "plain"}: no settled skeleton in ${explored.toLocaleString()} sequences`,
    firstFailure === null,
    firstFailure ? `stuck on: ${(firstFailure as Action[]).join(" ")}` : "",
  );
}

// ─── 3. Unit pins ────────────────────────────────────────────────────────
console.log("\nDecision pins");
check(
  "render paint is needed whenever the screen holds another document, whatever warmAppliedFor says",
  needsRenderWarmPaint({ selectedId: "A", isPageTemplateTab: false, contentTypeFor: "B", warmAppliedFor: "A" }),
);
check(
  "no render paint once the facts describe the selected document",
  !needsRenderWarmPaint({ selectedId: "A", isPageTemplateTab: false, contentTypeFor: "A", warmAppliedFor: null }),
);
check(
  "page templates never warm-paint",
  !needsRenderWarmPaint({ selectedId: "A", isPageTemplateTab: true, contentTypeFor: "B", warmAppliedFor: null }),
);
check(
  "an error shows instead of the skeleton",
  !showsLoadingSkeleton({ selectedId: "A", isLoading: false, error: "x", contentTypeFor: "B" }),
);
check("temp ids are recognised", isTempContentId("temp-1-0.5") && !isTempContentId("4252561d-1c5d-4558-a5fd-d230b515571e"));

console.log("\nCache age policy (tab-payload-cache.ts maxPaintAgeMs)");
{
  clearTabPayloadCache();
  clock = 1_800_000_000_000;
  cacheTabPayload("note-1", { contentType: "note" });
  cacheTabPayload("folder-1", { contentType: "folder" });
  clock += 10 * 60_000;
  check(
    "a note past the runtime's idle eviction is NOT painted (it would feed a stale payload to the rebuilt runtime's bootstrap)",
    readTabPayload("note-1") === undefined,
  );
  check(
    "a folder left 10 minutes still paints instantly (no runtime; revalidation corrects it)",
    readTabPayload("folder-1") !== undefined,
  );
  check(
    "notes stay coupled to the runtime's 5-minute idle eviction",
    maxPaintAgeMs({ contentType: "note" }) === TAB_PAYLOAD_MAX_AGE_MS && TAB_PAYLOAD_MAX_AGE_MS === 5 * 60_000,
  );
  check(
    "everything else gets the longer limit",
    maxPaintAgeMs({ contentType: "data" }) === TAB_PAYLOAD_NON_NOTE_MAX_AGE_MS &&
      TAB_PAYLOAD_NON_NOTE_MAX_AGE_MS > TAB_PAYLOAD_MAX_AGE_MS,
  );
  clearTabPayloadCache();
}

// ─── 4. Source pins ──────────────────────────────────────────────────────
console.log("\nMainPanelContent routes these decisions through pane-paint.ts");
const panel = readFileSync(
  join(__dirname, "../components/content/content/MainPanelContent.tsx"),
  "utf8",
);
for (const fn of ["needsRenderWarmPaint(", "effectAppliesWarmFacts(", "showsLoadingSkeleton("]) {
  check(`calls ${fn.slice(0, -1)}`, panel.includes(fn));
}
check(
  "never compares warmAppliedFor itself (the decision belongs to pane-paint.ts)",
  !/warmAppliedFor\s*[!=]==|[!=]==\s*warmAppliedFor/.test(panel),
);
check(
  "a temp placeholder gives up after TEMP_CONTENT_WAIT_MS instead of loading forever",
  panel.includes("TEMP_CONTENT_WAIT_MS") && panel.includes("TEMP_CONTENT_LOST_MESSAGE"),
);

if (failures > 0) {
  console.error(`\n✗ pane:paint:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("\n✓ pane:paint:check passed");
