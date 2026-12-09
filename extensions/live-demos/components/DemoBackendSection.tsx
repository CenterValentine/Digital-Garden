"use client";

/**
 * The Live Demo tab's Backend section (L3): the actions `garden.actions.json`
 * declares (on/off switches — D2 presets, applied to the live site at once),
 * the demo's own databases with seed / reset / clear / delete, the drafts'
 * third-party-scripts switch, and a week of gateway outcomes.
 *
 * Destructive buttons arm first ("Clear…" → "Confirm clear") instead of a
 * modal: one click away, never one MIS-click away.
 */

import { useState } from "react";
import { Database, Plug } from "lucide-react";
import { toast } from "sonner";
import { liveDemosApi, type DemoSummaryDto } from "../lib/api";
import { DemoSecretsSection } from "./DemoSecretsSection";

type DataOp = "clear" | "save-seed" | "reset" | "delete";

const KIND_VERB: Record<string, string> = {
  "db.read": "reads",
  "db.insert": "adds to",
  email: "sends",
  workflow: "runs",
  vendor: "calls",
  ai: "answers from",
};

const OP_LABEL: Record<DataOp, { idle: string; armed: string }> = {
  "save-seed": { idle: "Save as seed", armed: "Save as seed" },
  reset: { idle: "Reset to seed…", armed: "Confirm reset" },
  clear: { idle: "Clear rows…", armed: "Confirm clear" },
  delete: { idle: "Delete…", armed: "Confirm delete" },
};

export function DemoBackendSection({
  contentId,
  summary,
  busy,
  setBusy,
  onSummary,
}: {
  contentId: string;
  summary: DemoSummaryDto;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onSummary: (next: DemoSummaryDto) => void;
}) {
  const [armed, setArmed] = useState<{ op: DataOp; database: string } | null>(null);
  const backend = summary.backend;
  const section = "space-y-2 border-b border-border px-4 py-3";
  const heading = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
  const smallButton = "h-7 rounded-md border border-border px-2 text-xs hover:bg-muted disabled:opacity-50";
  const activity = backend.activity7d;
  const refused = activity.denied + activity.limited + activity.error;

  async function toggleAction(alias: string, enabled: boolean) {
    setBusy(true);
    const result = await liveDemosApi.update(contentId, { action: { alias, enabled } });
    setBusy(false);
    if (result.data) {
      onSummary(result.data);
      toast.success(enabled ? `"${alias}" is on` : `"${alias}" is off — calls to it are refused`);
    } else toast.error(result.error ?? "Couldn't change the action.");
  }

  async function toggleThirdParty(on: boolean) {
    setBusy(true);
    const result = await liveDemosApi.update(contentId, { thirdPartyInDrafts: on });
    setBusy(false);
    if (result.data) {
      onSummary(result.data);
      toast.success(on ? "Drafts load third-party scripts" : "Drafts block third-party scripts");
    } else toast.error(result.error ?? "Couldn't change the setting.");
  }

  async function runOp(op: DataOp, database: string) {
    const destructive = op !== "save-seed";
    if (destructive && (armed?.op !== op || armed.database !== database)) {
      setArmed({ op, database });
      return;
    }
    setArmed(null);
    setBusy(true);
    const result = await liveDemosApi.data(contentId, op, database);
    setBusy(false);
    if (result.data) onSummary(result.data);
    if (result.error) toast.error(result.error);
    else toast.success(result.message);
  }

  return (
    <>
      <div className={section}>
        <h3 className={`${heading} flex items-center gap-1.5`}>
          <Plug className="h-3.5 w-3.5" /> Backend
        </h3>
        {!backend.declared ? (
          <p className="text-xs text-muted-foreground">
            No <code className="font-mono">garden.actions.json</code> yet. Add one at the site root to let pages save to and read from
            the databases inside this demo with <code className="font-mono">dg.call()</code>.
          </p>
        ) : backend.errors.length > 0 ? (
          <div className="space-y-1 text-xs text-amber-700 dark:text-amber-400">
            <p>garden.actions.json has problems — the next publish is blocked until they&apos;re fixed:</p>
            <ul className="list-disc space-y-0.5 pl-4">
              {backend.errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
        ) : backend.actions.length === 0 ? (
          <p className="text-xs text-muted-foreground">garden.actions.json declares no actions.</p>
        ) : (
          <ul className="space-y-1.5">
            {backend.actions.map((action) => (
              <li key={action.alias} className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={action.enabled}
                  disabled={busy}
                  aria-label={`${action.alias} on`}
                  onChange={(event) => void toggleAction(action.alias, event.target.checked)}
                />
                <span className="min-w-0 flex-1">
                  <span className="font-mono">{action.alias}</span>{" "}
                  <span className="text-muted-foreground">
                    {KIND_VERB[action.kind] ?? action.kind} {action.databaseTitle} ({action.fields.join(", ") || "no inputs"})
                  </span>
                  {!action.inRelease && (
                    <span className="block text-[11px] text-amber-700 dark:text-amber-400">Not live yet — publish to take it live.</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
        {backend.releaseOnly.length > 0 && (
          <p className="text-[11px] text-muted-foreground">
            Still live from the published release: {backend.releaseOnly.join(", ")} (the next publish removes {backend.releaseOnly.length === 1 ? "it" : "them"}).
          </p>
        )}
        {summary.currentReleaseId && (
          <p className="text-[11px] text-muted-foreground">
            Last 7 days: {activity.ok} call{activity.ok === 1 ? "" : "s"} answered
            {refused > 0 ? ` · ${activity.denied} refused · ${activity.limited} rate-limited · ${activity.error} failed` : ""}
          </p>
        )}
        <label className="flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={backend.thirdPartyInDrafts}
            disabled={busy}
            onChange={(event) => void toggleThirdParty(event.target.checked)}
          />
          <span>
            Load third-party scripts in drafts
            <span className="block text-[11px] text-muted-foreground">
              Off by default: tracking and chat snippets (HubSpot, Intercom…) send the page address to their vendor, and a draft&apos;s
              address is its key. Library CDNs always load. The published site is unaffected.
            </span>
          </span>
        </label>
      </div>

      <div className={section}>
        <h3 className={`${heading} flex items-center gap-1.5`}>
          <Database className="h-3.5 w-3.5" /> Demo data
        </h3>
        {backend.databases.length === 0 ? (
          <p className="text-xs text-muted-foreground">No databases inside this demo. Create one here with + New, or ask an AI.</p>
        ) : (
          <ul className="space-y-2">
            {backend.databases.map((db) => (
              <li key={db.id} className="space-y-1">
                <p className="text-xs">
                  <span className="font-medium">{db.path}</span>
                  <span className="text-muted-foreground">
                    {db.seed ? ` · seed of ${db.seed.rows} row${db.seed.rows === 1 ? "" : "s"}` : " · no seed saved"}
                  </span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(["save-seed", "reset", "clear", "delete"] as DataOp[])
                    .filter((op) => op !== "reset" || db.seed)
                    .map((op) => {
                      const isArmed = armed?.op === op && armed.database === db.id;
                      return (
                        <button
                          key={op}
                          type="button"
                          disabled={busy}
                          className={`${smallButton} ${isArmed ? "border-red-500/60 text-red-700 dark:text-red-400" : ""}`}
                          onClick={() => void runOp(op, db.id)}
                          onBlur={() => isArmed && setArmed(null)}
                        >
                          {isArmed ? OP_LABEL[op].armed : OP_LABEL[op].idle}
                        </button>
                      );
                    })}
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] text-muted-foreground">
          Only databases inside this demo can be cleared, reset or deleted here. Delete moves to the trash.
        </p>
      </div>

      <DemoSecretsSection contentId={contentId} summary={summary} busy={busy} setBusy={setBusy} onSummary={onSummary} />
    </>
  );
}
