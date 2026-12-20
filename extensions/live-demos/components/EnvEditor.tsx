"use client";

/**
 * The `.env` editor (LIVE-DEMOS-PLAN L4, §15.3). The only screen that writes
 * values, and the only one that can show one — through Reveal, which the
 * server writes to the audit log. Everything else here is names, masked hints
 * and the account each key was checked against.
 */

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Eye, EyeOff, KeyRound, Loader2, Pencil, Plus, ShieldCheck, ShieldAlert, Trash2 } from "lucide-react";
import type { ExtensionContentViewerProps } from "@/lib/extensions/types";
import type { EnvAccountPin, EnvEntryView } from "@/lib/domain/env/entries";
import { isEnvName } from "@/lib/domain/env/entries";

interface EnvState {
  id: string;
  title: string;
  entries: EnvEntryView[];
  usedBy: Array<{ id: string; title: string; linked: boolean }>;
}

interface SaveData {
  probes: Array<{ name: string; vendor: string; pin?: EnvAccountPin; error?: string }>;
  state?: EnvState;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = (await response.json().catch(() => ({}))) as { success?: boolean; data?: T; error?: { message?: string } };
  if (!response.ok || !body.success) throw new Error(body.error?.message ?? "Something went wrong.");
  return body.data as T;
}

function pinText(pin: EnvAccountPin): string {
  const kind = pin.kind === "test" ? "test mode" : pin.kind === "sandbox" ? "test account" : pin.kind === "production" ? "PRODUCTION account" : "account";
  return `${pin.vendor} ${kind} ${pin.label ? `“${pin.label}” ` : ""}(${pin.accountId})`;
}

const inputClass = "h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-xs outline-none focus:ring-2 focus:ring-primary/40";

export function EnvEditor({ selectedContentId }: ExtensionContentViewerProps) {
  const envId = selectedContentId ?? "";
  const [state, setState] = useState<EnvState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ from: string | null; name: string; value: string } | null>(null);

  const load = useCallback(async () => {
    if (!envId) return;
    try {
      setState(await call<EnvState>(`/api/live-demos/env/${envId}`));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the .env.");
    }
  }, [envId]);

  useEffect(() => {
    void load();
  }, [load]);

  // A revealed value disappears after 30 seconds.
  useEffect(() => {
    if (Object.keys(revealed).length === 0) return;
    const timer = setTimeout(() => setRevealed({}), 30_000);
    return () => clearTimeout(timer);
  }, [revealed]);

  async function save(edits: Array<{ name: string; value?: string; renameFrom?: string; remove?: boolean }>, done?: string) {
    setBusy(true);
    try {
      const data = await call<SaveData>(`/api/live-demos/env/${envId}`, { method: "PATCH", body: JSON.stringify({ edits }) });
      if (data.state) setState(data.state);
      for (const probe of data.probes) {
        if (probe.pin) toast.success(`${probe.name}: ${pinText(probe.pin)}`);
        else toast.warning(`${probe.name}: ${probe.error ?? "the account couldn't be checked"}`, { description: "It will be checked again before a demo uses it." });
      }
      setEditing(null);
      setRevealed({});
      if (done) toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }

  async function reveal(name: string) {
    if (revealed[name]) {
      setRevealed(({ [name]: _gone, ...rest }) => rest);
      return;
    }
    try {
      const data = await call<{ value: string }>(`/api/live-demos/env/${envId}/reveal`, { method: "POST", body: JSON.stringify({ name }) });
      setRevealed((r) => ({ ...r, [name]: data.value }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't reveal.");
    }
  }

  function submitEditing() {
    if (!editing) return;
    const name = editing.name.trim();
    if (!isEnvName(name)) {
      toast.error("Names use letters, digits and _, starting with a letter or _.");
      return;
    }
    const edit: { name: string; value?: string; renameFrom?: string } = { name };
    if (editing.from && editing.from !== name) edit.renameFrom = editing.from;
    if (editing.value !== "" || !editing.from) edit.value = editing.value;
    void save([edit], editing.from ? `${name} saved` : `${name} added`);
  }

  if (error) return <div className="p-6 text-sm text-destructive">{error}</div>;
  if (!state) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col gap-4 overflow-y-auto p-6">
      <div className="flex items-start gap-3">
        <KeyRound className="mt-0.5 h-5 w-5 text-muted-foreground" />
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{state.title}</h2>
          <p className="text-xs text-muted-foreground">
            Keys and signing secrets for a Live Demo&apos;s actions. Values stay on the server: AI tools, search and sharing see the names only. Revealing a value here is logged.
          </p>
          <p className="text-xs text-muted-foreground">
            {state.usedBy.length === 0
              ? "No demo uses this yet: put it inside a Live Demo, or link it from a demo's Live Demo tab."
              : `Used by: ${state.usedBy.map((d) => `${d.title}${d.linked ? " (linked)" : ""}`).join(", ")}.`}
          </p>
        </div>
      </div>

      <div className="rounded-lg border border-border">
        {state.entries.length === 0 && !editing && <div className="p-4 text-sm text-muted-foreground">No entries yet.</div>}
        {state.entries.map((entry) =>
          editing?.from === entry.name ? null : (
            <div key={entry.name} className="flex items-center gap-3 border-b border-border px-3 py-2 last:border-b-0">
              <div className="min-w-0 flex-1">
                <div className="font-mono text-xs font-medium">{entry.name}</div>
                <div className="truncate font-mono text-xs text-muted-foreground">{revealed[entry.name] ?? entry.hint}</div>
                {entry.pin && (
                  <div className={`mt-0.5 flex items-center gap-1 text-[11px] ${entry.pin.kind === "production" ? "text-destructive" : "text-muted-foreground"}`}>
                    {entry.pin.kind === "production" ? <ShieldAlert className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />}
                    {pinText(entry.pin)}
                  </div>
                )}
              </div>
              <button type="button" className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" title={revealed[entry.name] ? "Hide" : "Reveal (logged)"} onClick={() => void reveal(entry.name)}>
                {revealed[entry.name] ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
              <button type="button" className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground" title="Rename or replace the value" onClick={() => setEditing({ from: entry.name, name: entry.name, value: "" })}>
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                className="rounded p-1.5 text-muted-foreground hover:bg-muted hover:text-destructive"
                title="Remove"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Remove ${entry.name}? Actions that use it stop working until it's added again.`)) void save([{ name: entry.name, remove: true }], `${entry.name} removed`);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ),
        )}
        {editing && (
          <form
            className="flex flex-col gap-2 border-t border-border bg-muted/30 p-3 sm:flex-row sm:items-center"
            onSubmit={(e) => {
              e.preventDefault();
              submitEditing();
            }}
          >
            <input className={`${inputClass} sm:w-56`} placeholder="NAME" value={editing.name} autoFocus onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <input
              className={inputClass}
              type="password"
              autoComplete="off"
              placeholder={editing.from ? "New value (leave empty to keep the current one)" : "Value (a TEST key — live keys are refused)"}
              value={editing.value}
              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            />
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="h-8 rounded-md bg-primary-fill px-3 text-xs font-medium text-primary-foreground disabled:opacity-50">
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save"}
              </button>
              <button type="button" className="h-8 rounded-md border border-border px-3 text-xs" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>

      {!editing && (
        <button type="button" className="flex w-fit items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs hover:bg-muted" onClick={() => setEditing({ from: null, name: "", value: "" })}>
          <Plus className="h-3.5 w-3.5" /> Add an entry
        </button>
      )}

      <p className="text-xs text-muted-foreground">
        Stripe, HubSpot and Intercom keys are checked against the vendor when you save, and again before a demo uses them each day: production accounts are never called, and an account that can&apos;t prove it&apos;s a test account must be on your Test accounts list (Settings → Extensions → Live Demos).
      </p>
    </div>
  );
}
