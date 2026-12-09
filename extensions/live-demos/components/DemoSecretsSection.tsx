"use client";

/**
 * The Live Demo tab's outbound half (L4): the `.env` files the demo's actions
 * can read (inside the demo, then linked — V11), the inbound hooks with the
 * address to give each vendor, and the records actions created in vendor test
 * accounts, with bulk delete (V9). Names only: no value is ever shown here.
 */

import { useState } from "react";
import { toast } from "sonner";
import { Copy, KeyRound, Link2, Trash2, Webhook } from "lucide-react";
import { ContentTreePicker, type PickerTarget } from "@/components/content/pickers/ContentTreePicker";
import { useContentStore } from "@/state/content-store";
import { liveDemosApi, type DemoSummaryDto } from "../lib/api";

const ENV_ONLY: ReadonlySet<string> = new Set(["env"]);

export function DemoSecretsSection({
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
  const backend = summary.backend;
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [armed, setArmed] = useState(false);
  const section = "space-y-2 border-b border-border px-4 py-3";
  const heading = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
  const smallButton = "h-7 rounded-md border border-border px-2 text-xs hover:bg-muted disabled:opacity-50";
  const linked = backend.env.filter((e) => e.linked).map((e) => e.id);

  async function refresh() {
    const next = await liveDemosApi.summary(contentId);
    if (next.data) onSummary(next.data);
  }

  async function setLinks(envIds: string[], done: string) {
    setBusy(true);
    const result = await liveDemosApi.linkEnv(contentId, envIds);
    setBusy(false);
    if (result.error) toast.error(result.error);
    else {
      toast.success(done);
      await refresh();
    }
  }

  async function deleteSelected() {
    if (!armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    setBusy(true);
    const result = await liveDemosApi.deleteRecords(contentId, [...selected]);
    setBusy(false);
    if (result.error || !result.data) {
      toast.error(result.error ?? "Couldn't delete.");
      return;
    }
    const { deleted, failed } = result.data;
    if (failed.length) toast.warning(`Deleted ${deleted}; ${failed.length} couldn't be: ${failed[0].error}`);
    else toast.success(`Deleted ${deleted} record${deleted === 1 ? "" : "s"} from the test account`);
    setSelected(new Set());
    await refresh();
  }

  const origin = summary.url.replace(/\/+$/, "");

  return (
    <>
      <div className={section}>
        <h3 className={`${heading} flex items-center gap-1.5`}>
          <KeyRound className="h-3.5 w-3.5" /> Keys (.env)
        </h3>
        {backend.env.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No .env yet. Add one inside the demo (+ New → Code → Environment) for keys and signing secrets — values stay on the server.
          </p>
        ) : (
          <ul className="space-y-1">
            {backend.env.map((env) => (
              <li key={env.id} className="flex items-start gap-2 text-xs">
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left hover:underline"
                  onClick={() => useContentStore.getState().setSelectedContentId(env.id, { title: env.title, contentType: "env" })}
                >
                  <span className="font-medium">{env.title}</span>
                  <span className="text-muted-foreground">{env.linked ? " · linked" : " · inside the demo"}</span>
                  <span className="block font-mono text-[11px] text-muted-foreground">{env.names.join(", ") || "(empty)"}</span>
                </button>
                {env.linked && (
                  <button
                    type="button"
                    className="rounded p-1 text-muted-foreground hover:text-foreground"
                    title="Unlink"
                    disabled={busy}
                    onClick={() => void setLinks(linked.filter((id) => id !== env.id), `Unlinked ${env.title}`)}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <button type="button" className={`${smallButton} flex items-center gap-1`} disabled={busy || linked.length >= 5} onClick={(e) => setPickerAnchor(e.currentTarget)}>
          <Link2 className="h-3 w-3" /> Link a .env from elsewhere…
        </button>
        <p className="text-[11px] text-muted-foreground">An entry inside the demo wins over a linked one with the same name. AI tools can&apos;t change links.</p>
        {pickerAnchor && (
          <ContentTreePicker
            anchorEl={pickerAnchor}
            eligibleTypes={ENV_ONLY}
            searchPlaceholder="Which .env should this demo read?"
            disabledIds={backend.env.map((e) => e.id)}
            disabledReason="Already used by this demo"
            onClose={() => setPickerAnchor(null)}
            onPick={(target: PickerTarget) => {
              setPickerAnchor(null);
              if (target.contentType !== "env") return;
              void setLinks([...linked, target.id], `Linked ${target.title}`);
            }}
          />
        )}
      </div>

      {(backend.hooks.length > 0 || backend.records.length > 0) && (
        <div className={section}>
          <h3 className={`${heading} flex items-center gap-1.5`}>
            <Webhook className="h-3.5 w-3.5" /> Hooks &amp; vendor records
          </h3>
          {backend.hooks.length > 0 && (
            <ul className="space-y-1.5">
              {backend.hooks.map((hook) => {
                const address = `${origin}${hook.path}`;
                const perApp = hook.verifier === "hubspot-v3" || hook.verifier === "intercom-sha1";
                return (
                  <li key={hook.name} className="text-xs">
                    <span className="font-mono">{hook.name}</span>{" "}
                    <span className="text-muted-foreground">
                      ({hook.verifier}) → {hook.target}
                    </span>
                    {perApp ? (
                      <span className="block text-[11px] text-muted-foreground">Arrives through the vendor app receiver (coming in a later release).</span>
                    ) : (
                      <button
                        type="button"
                        className="mt-0.5 flex max-w-full items-center gap-1 truncate font-mono text-[11px] text-muted-foreground hover:text-foreground"
                        title="Copy the address to give the vendor"
                        onClick={() => void navigator.clipboard.writeText(address).then(() => toast.success("Hook address copied"))}
                      >
                        <Copy className="h-3 w-3 shrink-0" /> <span className="truncate">{address}</span>
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {backend.records.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] text-muted-foreground">
                Records this demo&apos;s actions created in vendor test accounts ({backend.records.length}). Nothing is deleted automatically.
              </p>
              <ul className="max-h-40 space-y-0.5 overflow-y-auto">
                {backend.records.map((r) => (
                  <li key={r.eventId} className="flex items-center gap-2 text-[11px]">
                    <input
                      type="checkbox"
                      checked={selected.has(r.eventId)}
                      onChange={(e) => {
                        const next = new Set(selected);
                        if (e.target.checked) next.add(r.eventId);
                        else next.delete(r.eventId);
                        setSelected(next);
                        setArmed(false);
                      }}
                    />
                    <span className="font-mono">{r.vendor}</span>
                    <span className="truncate font-mono text-muted-foreground">{r.id}</span>
                    <span className="ml-auto text-muted-foreground">{r.alias}</span>
                  </li>
                ))}
              </ul>
              <div className="flex gap-1.5">
                <button type="button" className={smallButton} onClick={() => setSelected(new Set(backend.records.map((r) => r.eventId)))}>
                  Select all
                </button>
                <button
                  type="button"
                  className={`${smallButton} ${armed ? "border-red-500/60 text-red-700 dark:text-red-400" : ""}`}
                  disabled={busy || selected.size === 0}
                  onClick={() => void deleteSelected()}
                  onBlur={() => setArmed(false)}
                >
                  {armed ? `Confirm delete ${selected.size}` : `Delete ${selected.size || ""} from the vendor…`}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
