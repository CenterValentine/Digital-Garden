/**
 * Admin — Thinketh
 *
 * The thinketh.is marketing site's one switch (live pricing vs. the
 * early-access waitlist, THINKETH-REBRAND-PLAN.md D2) and the waitlist it
 * collects (D3: a PlatformSetting row until Stripe brings a real table).
 */

import { getSurfaceStyles } from "@/lib/design/system";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { PLATFORM_SETTINGS } from "@/lib/domain/platform-settings/registry";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { readWaitlist, WAITLIST_MAX_ENTRIES } from "@/lib/domain/platform/waitlist";
import { PlatformSettingSwitch } from "@/components/admin/PlatformSettingSwitch";

export const dynamic = "force-dynamic";

export default async function AdminThinkethPage() {
  await requireRole("owner");
  const [livePricing, waitlist] = await Promise.all([getPlatformSetting("thinketh.livePricing"), readWaitlist()]);
  const glass0 = getSurfaceStyles("glass-0");
  const card = { background: glass0.background, backdropFilter: glass0.backdropFilter };
  const spec = PLATFORM_SETTINGS["thinketh.livePricing"];
  const newestFirst = [...waitlist].sort((a, b) => (b.updatedAt ?? b.at).localeCompare(a.updatedAt ?? a.at));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Thinketh</h1>
        <p className="text-muted-foreground mt-2">The thinketh.is marketing site: what the Pricing page offers, and who has asked for early access.</p>
      </div>

      <div className="border border-black/10 dark:border-white/10 rounded-lg p-6" style={card}>
        <PlatformSettingSwitch settingKey="thinketh.livePricing" label={spec.label} description={spec.description} initialValue={livePricing} />
      </div>

      <div className="border border-black/10 dark:border-white/10 rounded-lg p-6 space-y-4" style={card}>
        <div className="flex items-baseline justify-between">
          <h3 className="text-lg font-semibold">Early-access requests</h3>
          <span className="text-sm text-muted-foreground">
            {waitlist.length} of {WAITLIST_MAX_ENTRIES.toLocaleString()}
          </span>
        </div>
        {newestFirst.length === 0 ? (
          <p className="text-sm text-muted-foreground">No requests yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="font-normal pb-1">When</th>
                <th className="font-normal pb-1">Name</th>
                <th className="font-normal pb-1">Email</th>
                <th className="font-normal pb-1">For</th>
                <th className="font-normal pb-1">Note</th>
              </tr>
            </thead>
            <tbody>
              {newestFirst.map((entry) => (
                <tr key={entry.email} className="border-t border-black/5 dark:border-white/5 align-top">
                  <td className="py-1.5 pr-3 whitespace-nowrap">{new Date(entry.updatedAt ?? entry.at).toLocaleDateString()}</td>
                  <td className="py-1.5 pr-3">{entry.name || "—"}</td>
                  <td className="py-1.5 pr-3">
                    <a href={`mailto:${entry.email}`} className="underline underline-offset-2">
                      {entry.email}
                    </a>
                  </td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{entry.plantingFor}</td>
                  <td className="py-1.5 text-muted-foreground">{entry.note || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
