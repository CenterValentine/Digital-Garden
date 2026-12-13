"use client";

/**
 * Settings → Live Demos → Test accounts (§15.8 layer 2, V2). Vendor accounts
 * the owner vouches for as test accounts, for vendors whose API can't say so
 * itself (Intercom; HubSpot standard portals). Production accounts are refused
 * even when listed. Written only here — never by an AI or MCP tool.
 */

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { SettingSection } from "@/components/settings/ui/SettingSection";
import { liveDemosApi, type TestAccountDto } from "../lib/api";

const VENDORS: Array<{ id: TestAccountDto["vendor"]; label: string; hint: string }> = [
  { id: "intercom", label: "Intercom", hint: "Workspace (app) id, e.g. abc12def" },
  { id: "hubspot", label: "HubSpot", hint: "Portal id (Hub ID), e.g. 12345678" },
  { id: "stripe", label: "Stripe", hint: "Account id, e.g. acct_1A2B… (test keys are recognised without listing)" },
];

export function TestAccountsSection() {
  const [accounts, setAccounts] = useState<TestAccountDto[] | null>(null);
  const [draft, setDraft] = useState<{ vendor: TestAccountDto["vendor"]; accountId: string; label: string }>({ vendor: "intercom", accountId: "", label: "" });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void liveDemosApi.testAccounts().then((result) => {
      if (!cancelled) setAccounts(result.data ?? []);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function save(next: TestAccountDto[], done: string) {
    setBusy(true);
    const result = await liveDemosApi.saveTestAccounts(next);
    setBusy(false);
    if (result.data) {
      setAccounts(result.data);
      toast.success(done);
    } else toast.error(result.error ?? "Couldn't save.");
  }

  const hint = VENDORS.find((v) => v.id === draft.vendor)?.hint ?? "";
  const field = "h-8 rounded-md border border-border bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-primary/40";

  return (
    <SettingSection
      title="Test accounts"
      description="Vendor accounts your demos may call when the vendor can't confirm a test account by itself. Production accounts are never called, listed or not."
    >
      {accounts === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="space-y-3">
          {accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">None listed. Stripe test keys and HubSpot developer test accounts work without listing.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {accounts.map((a) => (
                <li key={`${a.vendor}:${a.accountId}`} className="flex items-center gap-2">
                  <span className="w-20 text-muted-foreground">{VENDORS.find((v) => v.id === a.vendor)?.label}</span>
                  <span className="font-mono">{a.accountId}</span>
                  {a.label && <span className="text-muted-foreground">· {a.label}</span>}
                  <button
                    type="button"
                    className="ml-auto rounded p-1 text-muted-foreground hover:text-destructive"
                    title="Remove"
                    disabled={busy}
                    onClick={() => void save(accounts.filter((x) => x !== a), "Removed — demos using that account stop at their next call")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const accountId = draft.accountId.trim();
              if (!accountId) return;
              void save([...accounts, { vendor: draft.vendor, accountId, label: draft.label.trim(), addedAt: new Date().toISOString() }], "Test account added").then(() =>
                setDraft({ ...draft, accountId: "", label: "" }),
              );
            }}
          >
            <select className={field} value={draft.vendor} onChange={(e) => setDraft({ ...draft, vendor: e.target.value as TestAccountDto["vendor"] })}>
              {VENDORS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
            <input className={`${field} w-48 font-mono`} placeholder="Account id" title={hint} value={draft.accountId} onChange={(e) => setDraft({ ...draft, accountId: e.target.value })} />
            <input className={`${field} w-40`} placeholder="Label (optional)" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
            <button type="submit" disabled={busy || !draft.accountId.trim()} className="flex h-8 items-center gap-1 rounded-md border border-border px-3 text-sm hover:bg-muted disabled:opacity-50">
              <Plus className="h-3.5 w-3.5" /> Add
            </button>
          </form>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
      )}
    </SettingSection>
  );
}
