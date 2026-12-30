"use client";

/** The lab journal: which idea is showing, what it tests, how it is doing. */

import { useState } from "react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { GARDEN_CONCEPTS } from "../concepts";
import { GARDEN_STATUSES, type GardenJournalEntry, type GardenStatus } from "../journal";
import { GARDEN_OPENINGS, gardenOpening, GARDEN_TRIALS, GARDEN_WINNERS, type GardenOpening } from "../motion";
import { useGardenStore } from "../state/garden-store";
import type { GardenStats } from "../types";

export interface Readings extends Partial<GardenStats> {
  firstPictureMs?: number;
}

interface LabPanelProps {
  conceptId: string;
  onSelect: (id: string) => void;
  entry: GardenJournalEntry | undefined;
  canEdit: boolean;
  onSave: (entry: GardenJournalEntry) => Promise<void>;
  readings: Readings;
}

export function LabPanel({ conceptId, onSelect, entry, canEdit, onSave, readings }: LabPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const concept = GARDEN_CONCEPTS.find((c) => c.id === conceptId);

  if (collapsed) {
    return (
      <aside className="shrink-0 border-l border-border p-2">
        <button type="button" onClick={() => setCollapsed(false)} aria-label="Show the lab journal" className="rounded p-1">
          <PanelRightOpen className="h-4 w-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside aria-label="Lab journal" className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border p-4 text-sm max-md:hidden">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Lab journal</h2>
        <button type="button" onClick={() => setCollapsed(true)} aria-label="Hide the lab journal" className="rounded p-1">
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      <ul className="flex flex-col gap-1">
        {GARDEN_CONCEPTS.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              disabled={!c.load}
              aria-current={c.id === conceptId ? "true" : undefined}
              onClick={() => onSelect(c.id)}
              className="flex w-full items-center justify-between rounded-md border border-transparent px-2 py-1.5 text-left aria-[current=true]:border-border disabled:text-muted-foreground"
            >
              <span>{c.title}</span>
              <span className="text-xs text-muted-foreground">{c.load ? c.engine : "planned"}</span>
            </button>
          </li>
        ))}
      </ul>

      {concept ? <p className="text-muted-foreground">{concept.question}</p> : null}

      <OpeningPicker />

      {canEdit ? (
        // Keyed so switching ideas starts from that idea's saved notes.
        <Notes key={conceptId} entry={entry} onSave={onSave} />
      ) : null}

      <dl className="mt-auto grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border pt-3 text-xs">
        <dt className="text-muted-foreground">First picture</dt>
        <dd>{readings.firstPictureMs !== undefined ? `${readings.firstPictureMs} ms` : "–"}</dd>
        <dt className="text-muted-foreground">Draw calls</dt>
        <dd>{readings.drawCalls ?? "–"}</dd>
        <dt className="text-muted-foreground">Triangles</dt>
        <dd>{readings.triangles?.toLocaleString() ?? "–"}</dd>
        <dt className="text-muted-foreground">Frames/s moving</dt>
        <dd>{readings.fps ?? "–"}</dd>
        <dt className="text-muted-foreground">Graphics</dt>
        <dd>{readings.backend ?? "–"}</dd>
      </dl>
    </aside>
  );
}

function OpeningChoice({ opening }: { opening: GardenOpening }) {
  const openingId = useGardenStore((s) => s.openingId);
  const replay = useGardenStore((s) => s.replay);
  const current = opening.id === gardenOpening(openingId).id;
  return (
    <button
      type="button"
      aria-pressed={current}
      onClick={() => replay(current ? undefined : opening.id)}
      className="rounded-md border border-transparent px-1 py-1 text-xs aria-pressed:border-border"
    >
      {opening.label}
    </button>
  );
}

function OpeningPicker() {
  const openingId = useGardenStore((s) => s.openingId);
  const replay = useGardenStore((s) => s.replay);
  return (
    <fieldset className="flex flex-col gap-2 border-t border-border pt-3">
      <legend className="sr-only">Opening animation</legend>
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground">Opening</span>
        <button type="button" onClick={() => replay()} className="rounded-md border border-border px-2 py-0.5 text-xs">
          Replay
        </button>
      </div>
      {[
        { title: "Winners", choices: GARDEN_WINNERS },
        { title: "On trial", choices: GARDEN_TRIALS },
      ].map((group) => (
        <div key={group.title} role="group" aria-label={group.title} className="grid grid-cols-4 gap-1">
          <span className="col-span-4 text-xs text-muted-foreground">{group.title}</span>
          {group.choices.map((id) => (
            <OpeningChoice key={id} opening={gardenOpening(id)} />
          ))}
        </div>
      ))}
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">Set aside</summary>
        <div role="group" aria-label="Set aside" className="mt-1 grid grid-cols-4 gap-1">
          {GARDEN_OPENINGS.filter((o) => !GARDEN_WINNERS.includes(o.id) && !GARDEN_TRIALS.includes(o.id)).map((o) => (
            <OpeningChoice key={o.id} opening={o} />
          ))}
        </div>
      </details>
      <p className="text-xs text-muted-foreground">{gardenOpening(openingId).feel}</p>
    </fieldset>
  );
}

function Notes({ entry, onSave }: { entry: GardenJournalEntry | undefined; onSave: LabPanelProps["onSave"] }) {
  const [status, setStatus] = useState<GardenStatus>(entry?.status ?? "growing");
  const [notes, setNotes] = useState(entry?.notes ?? "");
  const [saving, setSaving] = useState(false);
  const changed = status !== (entry?.status ?? "growing") || notes !== (entry?.notes ?? "");

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        await onSave({ status, notes });
        setSaving(false);
      }}
    >
      <label className="flex items-center justify-between gap-2">
        <span className="text-muted-foreground">Status</span>
        <select value={status} onChange={(e) => setStatus(e.target.value as GardenStatus)} className="rounded-md border border-border bg-card px-2 py-1">
          {GARDEN_STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <textarea
        aria-label="Notes and verdict"
        placeholder="What works, what doesn't, and why"
        value={notes}
        maxLength={8000}
        rows={8}
        onChange={(e) => setNotes(e.target.value)}
        className="resize-y rounded-md border border-border bg-transparent p-2"
      />
      <button type="submit" disabled={!changed || saving} className="self-end rounded-md border border-border px-3 py-1 disabled:opacity-50">
        {saving ? "Saving" : "Save"}
      </button>
    </form>
  );
}
