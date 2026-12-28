"use client";

/**
 * A new site: its name, and the web address drawn among the ones you have.
 * The address tidies itself as you type and says whether it is free.
 */

import { useEffect, useId, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/core/utils";
import {
  errorCls,
  fieldCls,
  helpCls,
  labelCls,
  linkBtn,
  primaryBtn,
} from "@/extensions/publishing/components/form-styles";
import { absoluteAddress, displayAddress } from "@/extensions/publishing/lib/client-api";
import { tidyAddressName } from "@/extensions/publishing/lib/slug";
import type { SiteRow } from "./types";

interface Verdict {
  name: string;
  available: boolean;
  error?: string;
  free?: string | null;
}

interface NewSiteFormProps {
  sites: readonly SiteRow[];
  /** "thinketh.is", when sites get an address under it. */
  platformDomain: string | null;
  /** Put the cursor in the name. */
  focus: boolean;
  onCreated: (site: { displayName: string; slug: string }) => Promise<void>;
}

export function NewSiteForm({ sites, platformDomain, focus, onCreated }: NewSiteFormProps) {
  const id = useId();
  const [name, setName] = useState("");
  // Null while the address follows the name.
  const [typed, setTyped] = useState<string | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shown = typed ?? tidyAddressName(name).replace(/-+$/, "");
  // A hyphen at the end may be on its way to the next word.
  const address = shown.replace(/-+$/, "");
  const checked = verdict?.name === address ? verdict : null;
  const suffix = platformDomain ? `.${platformDomain}` : "";
  const ready = name.trim() !== "" && address !== "" && checked?.available !== false && !busy;

  useEffect(() => {
    if (!address) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/user/tenants/address?name=${encodeURIComponent(address)}`, {
          signal: request.signal,
        });
        // No answer is not a "no": creating the site checks again.
        if (res.ok) setVerdict({ name: address, ...((await res.json()) as Omit<Verdict, "name">) });
      } catch {
        // Typing went on, or the connection dropped.
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [address]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/user/tenants", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ displayName: name.trim(), slug: address }),
      });
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) throw new Error(body?.error ?? "The site couldn't be created. Try again.");
      await onCreated({ displayName: name.trim(), slug: address });
      setName("");
      setTyped(null);
      setVerdict(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The site couldn't be created. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-6 p-4 md:grid-cols-2">
      <div className="space-y-4">
        <div>
          <label htmlFor={`${id}-name`} className={labelCls}>Name</label>
          <input
            id={`${id}-name`}
            autoFocus={focus}
            className={fieldCls}
            placeholder="My recipes"
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${id}-address`} className={labelCls}>Web address</label>
          <div className="flex items-center gap-1">
            <input
              id={`${id}-address`}
              className={cn(fieldCls, "min-w-0 flex-1 font-mono")}
              placeholder="my-recipes"
              spellCheck={false}
              autoCapitalize="none"
              autoComplete="off"
              value={shown}
              aria-invalid={checked?.available === false}
              aria-describedby={`${id}-help`}
              onChange={(e) => setTyped(tidyAddressName(e.target.value))}
              // Left empty, it follows the name again. Not sooner, or clearing it to retype would refill it.
              onBlur={() => typed === "" && setTyped(null)}
            />
            {suffix && <span className="shrink-0 font-mono text-sm text-ink-muted">{suffix}</span>}
          </div>
          <div id={`${id}-help`} aria-live="polite">
            {!address ? (
              <p className={helpCls}>Follows the name. Spaces become hyphens.</p>
            ) : !checked ? (
              <p className={cn(helpCls, "flex items-center gap-1")}>
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Checking…
              </p>
            ) : checked.available ? (
              <p className="mt-1 flex items-center gap-1 text-xs text-ink-accent">
                <Check className="h-3 w-3" aria-hidden /> Available
              </p>
            ) : (
              <p className={errorCls}>
                {checked.error}{" "}
                {checked.free && (
                  <button type="button" className={linkBtn} onClick={() => setTyped(checked.free ?? null)}>
                    Use {checked.free} instead
                  </button>
                )}
              </p>
            )}
          </div>
        </div>
        {error && <p role="alert" className={errorCls}>{error}</p>}
        <button type="submit" className={primaryBtn} disabled={!ready}>
          {busy ? "Creating…" : "Create site"}
        </button>
      </div>

      <section aria-label="Your web addresses" className="min-w-0">
        <h3 className="mb-2 text-xs font-semibold text-ink-muted">Your web addresses</h3>
        <ul className="max-h-64 space-y-0.5 overflow-y-auto">
          <li className="flex items-baseline gap-3 rounded-md px-2 py-1 text-sm font-medium text-ink-accent">
            <span className="min-w-0 flex-1 truncate font-mono">
              {address || "…"}
              {suffix}
            </span>
            <span className="shrink-0 rounded-full border border-current px-1.5 text-[11px]">New</span>
          </li>
          {sites.map((site) => (
            <li key={site.id} className="truncate px-2 py-1 font-mono text-sm text-ink-muted" title={site.displayName}>
              {displayAddress(absoluteAddress(site.publicUrl ?? "")).replace(/\/$/, "")}
            </li>
          ))}
        </ul>
      </section>
    </form>
  );
}
