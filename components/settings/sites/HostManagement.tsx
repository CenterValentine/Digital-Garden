/**
 * HostManagement — custom hostname claiming UI for a single tenant.
 *
 * Renders inside the Sites settings page when the user expands a site
 * row. Three states per host:
 *   - Pending verification: shows DNS records to configure + "Verify" button
 *   - Verified: shows green badge + "Remove" button
 *   - Auto-managed (from backfill, like davidvalentine.org): shows lock icon
 *
 * Vercel Domains API is the source of truth for verification status. We
 * mirror it in the TenantHost table; the proxy filters to verified rows.
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, Globe, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";

type DnsInstruction = {
  recordType: "CNAME" | "A";
  recordName: string;
  recordValue: string;
  rationale: string;
};

type VercelConfigData = {
  verification?: { type: string; domain: string; value: string; reason: string }[];
  dnsInstructions?: DnsInstruction[];
};

export type HostRow = {
  host: string;
  isPrimary: boolean;
  createdAt: string;
  verifiedAt: string | null;
  vercelConfigData: VercelConfigData | null;
};

type HostsResponse = {
  hosts: HostRow[];
  // Phase 12 fields. Always present after the backend ships; defaulted
  // for forward-compat if the response is somehow truncated.
  canClaimCustomHosts?: boolean;
  tenantSlug?: string;
  platformDomain?: string | null;
};

interface HostManagementProps {
  tenantId: string;
}

export function HostManagement({ tenantId }: HostManagementProps) {
  const [hosts, setHosts] = useState<HostRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [newHost, setNewHost] = useState("");
  const [isAdding, setIsAdding] = useState(false);
  const isAddingRef = useRef(false);
  const [verifyingHost, setVerifyingHost] = useState<string | null>(null);
  // Phase 12 permission state. Default to false so the form stays hidden
  // until the server confirms permission — fails-closed during loading.
  const [canClaim, setCanClaim] = useState(false);

  const loadHosts = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch(`/api/user/tenants/${tenantId}/hosts`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as HostsResponse;
      setHosts(data.hosts);
      setCanClaim(data.canClaimCustomHosts === true);
    } catch (err) {
      toast.error("Domains couldn't be loaded", {
        description: err instanceof Error ? err.message : "Please try again",
      });
    } finally {
      setIsLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void loadHosts();
  }, [loadHosts]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isAddingRef.current) return;
    const trimmed = newHost.trim().toLowerCase();
    if (!trimmed) return;
    isAddingRef.current = true;
    setIsAdding(true);
    try {
      const res = await fetch(`/api/user/tenants/${tenantId}/hosts`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ host: trimmed }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error ?? `HTTP ${res.status}`);
      }
      setNewHost("");
      await loadHosts();
      toast.success("Domain added", {
        description: "Add the DNS records shown here to finish.",
        icon: <Check className="h-4 w-4" />,
      });
    } catch (err) {
      toast.error("The domain couldn't be added", {
        description: err instanceof Error ? err.message : "Please try again",
      });
    } finally {
      isAddingRef.current = false;
      setIsAdding(false);
    }
  };

  const handleVerify = async (host: string) => {
    setVerifyingHost(host);
    try {
      const res = await fetch(
        `/api/user/tenants/${tenantId}/hosts/${encodeURIComponent(host)}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "verify" }),
        },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error ?? `HTTP ${res.status}`);
      }
      const updated = (await res.json()) as HostRow;
      await loadHosts();
      if (updated.verifiedAt) {
        toast.success(`${host} is connected`, { icon: <Check className="h-4 w-4" /> });
      } else {
        toast.info(`${host} isn't connected yet`, {
          description:
            "DNS changes can take a few minutes. Try again shortly.",
        });
      }
    } catch (err) {
      toast.error("The check didn't work", {
        description: err instanceof Error ? err.message : "Please try again",
      });
    } finally {
      setVerifyingHost(null);
    }
  };

  const handleRemove = async (host: string) => {
    if (!window.confirm(`Remove ${host}?\n\nIt will stop routing to this site.`)) {
      return;
    }
    try {
      const res = await fetch(
        `/api/user/tenants/${tenantId}/hosts/${encodeURIComponent(host)}`,
        { method: "DELETE" },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error ?? `HTTP ${res.status}`);
      }
      await loadHosts();
      toast.success(`Removed ${host}`, { icon: <Check className="h-4 w-4" /> });
    } catch (err) {
      toast.error("The domain couldn't be removed", {
        description: err instanceof Error ? err.message : "Please try again",
      });
    }
  };

  const copyToClipboard = (value: string, label: string) => {
    void navigator.clipboard.writeText(value).then(
      () => toast.success(`Copied ${label}`),
      () => toast.error("Failed to copy"),
    );
  };

  return (
    <div className="space-y-3">
      {/* Existing hosts list */}
      {isLoading ? (
        <p className="text-xs text-ink-muted">Loading…</p>
      ) : hosts.length === 0 ? (
        <p className="text-xs text-ink-muted">No domain connected yet.</p>
      ) : (
        <ul className="space-y-2">
          {hosts.map((h) => (
            <li
              key={h.host}
              className="rounded-md border border-(--edge) p-3 space-y-2"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Globe className="h-3 w-3 text-ink-muted shrink-0" />
                  <span className="font-mono text-sm truncate">{h.host}</span>
                  {h.verifiedAt ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-current text-ink-accent text-xs px-2 py-0.5 shrink-0">
                      <Check className="h-3 w-3" /> Connected
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-current text-ink-brand text-xs px-2 py-0.5 shrink-0">
                      Waiting for DNS
                    </span>
                  )}
                  {h.isPrimary && (
                    <span className="inline-flex items-center rounded-full border border-current text-ink-muted text-xs px-2 py-0.5 shrink-0">
                      Main address
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {!h.verifiedAt && (
                    <button
                      type="button"
                      onClick={() => void handleVerify(h.host)}
                      disabled={verifyingHost === h.host}
                      className="text-xs text-ink-accent px-2 py-1 rounded hover:bg-wash-1 disabled:opacity-40 flex items-center gap-1"
                    >
                      {verifyingHost === h.host ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      Re-check
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleRemove(h.host)}
                    className="text-ink-muted hover:text-ink-danger p-1 rounded"
                    aria-label={`Remove ${h.host}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {!h.verifiedAt && h.vercelConfigData?.dnsInstructions && (
                <div className="text-xs space-y-2 pt-2 border-t border-(--edge)/35">
                  <div className="text-ink-muted">
                    Add these DNS records at your registrar:
                  </div>
                  {h.vercelConfigData.dnsInstructions.map((dns, i) => (
                    <div key={i} className="space-y-1">
                      <div className="grid grid-cols-[max-content_1fr_max-content] gap-2 items-center">
                        <span className="font-mono bg-wash-1 px-1.5 py-0.5 rounded text-ink">
                          {dns.recordType}
                        </span>
                        <span className="font-mono text-ink-muted">
                          name: {dns.recordName}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-ink-muted text-[11px]">value:</span>
                        <code className="flex-1 font-mono bg-wash-1 px-2 py-1 rounded text-[11px] text-ink">
                          {dns.recordValue}
                        </code>
                        <button
                          type="button"
                          onClick={() =>
                            copyToClipboard(dns.recordValue, dns.recordType)
                          }
                          className="text-ink-muted hover:text-ink p-1"
                          aria-label="Copy value"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                      <p className="text-[11px] text-ink-muted">{dns.rationale}</p>
                    </div>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Custom domain section — gated by canClaimCustomHosts. */}
      <div className="pt-2 space-y-2">
        <p className="text-xs text-ink-muted">Connect a domain you already own, such as mysite.com.</p>
        {canClaim ? (
          <form onSubmit={handleAdd} className="flex gap-2">
            <input
              type="text"
              aria-label="Domain"
              placeholder="mysite.com"
              value={newHost}
              onChange={(e) => setNewHost(e.target.value)}
              className="flex-1 rounded-md border border-(--edge) surface-base px-3 py-1.5 text-sm font-mono placeholder:text-ink-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <button
              type="submit"
              disabled={isAdding || !newHost.trim()}
              className="rounded-md border border-(--edge) px-3 py-1.5 text-sm text-ink hover:bg-wash-1 disabled:opacity-50"
            >
              {isAdding ? "Connecting…" : "Connect"}
            </button>
          </form>
        ) : (
          <p className="text-xs text-ink-muted leading-relaxed">
            Connecting your own domain isn&apos;t turned on for your account. Ask the owner of this
            platform to turn it on.
          </p>
        )}
      </div>
    </div>
  );
}
