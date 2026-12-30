/**
 * Settings → Sites & Domains. Works and reads like the Publishing panel:
 * sites by their address, and a new one drawn among them before it exists.
 */

"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { NewSiteForm } from "@/components/settings/sites/NewSiteForm";
import { SiteCard } from "@/components/settings/sites/SiteCard";
import type { SiteRow } from "@/components/settings/sites/types";
import { SettingsPage } from "@/components/settings/ui";
import { secondaryBtn } from "@/extensions/publishing/components/form-styles";
import { PUBLISHING_VIEW_ID } from "@/extensions/publishing/manifest";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";

interface SitesResponse {
  tenants: SiteRow[];
  primaryTenantId: string | null;
  platformDomain: string | null;
}

export default function SitesSettingsPage() {
  const router = useRouter();
  const [data, setData] = useState<SitesResponse | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/user/tenants");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as SitesResponse);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is set after the fetch resolves
    void load();
  }, [load]);

  const openPublishing = () => {
    useLeftPanelViewStore.getState().setActiveView(PUBLISHING_VIEW_ID);
    router.push("/content");
  };

  return (
    <SettingsPage
      title="Sites & Domains"
      description="Each site has its own web address. Its sections and articles are in the Publishing panel."
      actions={
        <button type="button" className={secondaryBtn} onClick={openPublishing}>
          Open Publishing
        </button>
      }
    >
      {failed && (
        <p role="alert" className="text-sm text-ink-danger">
          Your sites couldn&apos;t be loaded.{" "}
          <button type="button" className="underline" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!data && !failed && <p className="text-sm text-ink-muted">Loading your sites…</p>}
      {data && (
        <>
          <section aria-label="New site" className="overflow-hidden rounded-lg border border-(--edge) surface-raised">
            <h2 className="border-b border-(--edge) surface-chrome px-4 py-2.5 font-semibold text-ink">New site</h2>
            <NewSiteForm
              sites={data.tenants}
              platformDomain={data.platformDomain}
              // "New site" in the Publishing panel links to ?new.
              focus={new URLSearchParams(window.location.search).has("new")}
              onCreated={async (site) => {
                toast.success(`${site.displayName} was created.`, {
                  description: "Next, give it a section.",
                  action: { label: "Open Publishing", onClick: openPublishing },
                });
                await load();
              }}
            />
          </section>
          {data.tenants.length > 0 && (
            <div className="space-y-4">
              <h2 className="text-base font-semibold text-ink">Your sites</h2>
              {data.tenants.map((site) => (
                <SiteCard
                  key={site.id}
                  site={site}
                  isMain={site.id === data.primaryTenantId}
                  platformDomain={data.platformDomain}
                  onChanged={load}
                  designHere={new URLSearchParams(window.location.search).get("design") === site.id}
                />
              ))}
            </div>
          )}
        </>
      )}
    </SettingsPage>
  );
}
