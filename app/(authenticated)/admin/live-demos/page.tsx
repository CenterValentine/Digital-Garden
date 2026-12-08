/**
 * Admin — Live Demos
 *
 * How garden_demo_render sees a demo here, the switch for the paid Vercel
 * Sandbox backend (default OFF, D25), and this month's sandbox spend against
 * the hard wall (D19). Server component: env values never reach the client,
 * only "set / not set".
 */

import { getSurfaceStyles } from "@/lib/design/system";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { PLATFORM_SETTINGS } from "@/lib/domain/platform-settings/registry";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { getDemoOrigin } from "@/extensions/live-demos/server/config";
import { sandboxCredentialsAvailable } from "@/extensions/live-demos/server/sandbox-render";
import { sandboxLedgerSummary } from "@/extensions/live-demos/server/sandbox-ledger";
import { formatUsd } from "@/extensions/live-demos/lib/sandbox-cost";
import { PlatformSettingSwitch } from "@/components/admin/PlatformSettingSwitch";

export const dynamic = "force-dynamic";

export default async function AdminLiveDemosPage() {
  await requireRole("owner");
  const [sandboxOn, ledger] = await Promise.all([
    getPlatformSetting("liveDemos.sandboxRender"),
    sandboxLedgerSummary(),
  ]);
  const glass0 = getSurfaceStyles("glass-0");
  const card = { background: glass0.background, backdropFilter: glass0.backdropFilter };
  const spec = PLATFORM_SETTINGS["liveDemos.sandboxRender"];
  const explicitProject = Boolean(process.env.DEMO_SANDBOX_TOKEN && process.env.DEMO_SANDBOX_TEAM_ID && process.env.DEMO_SANDBOX_PROJECT_ID);
  const production = process.env.NODE_ENV === "production";

  const rows: Array<{ label: string; value: string; ok: boolean }> = [
    { label: "LIVE_DEMOS_ORIGIN", value: getDemoOrigin() ? "Set" : "Not set — demos can't be served or rendered", ok: Boolean(getDemoOrigin()) },
    {
      label: "1. Render service",
      value: process.env.DEMO_RENDER_URL ? "DEMO_RENDER_URL set (tried first, free)" : "DEMO_RENDER_URL not set",
      ok: Boolean(process.env.DEMO_RENDER_URL),
    },
    {
      label: "2. Vercel Sandbox",
      value: !sandboxOn
        ? "Off"
        : !sandboxCredentialsAvailable()
          ? "On, but no credentials here (DEMO_SANDBOX_TOKEN / _TEAM_ID / _PROJECT_ID)"
          : explicitProject
            ? "On — dedicated project"
            : "On — this deployment's own project (OIDC)",
      ok: sandboxOn && sandboxCredentialsAvailable(),
    },
    {
      label: "3. Local Playwright",
      value: production ? "Not in production" : "Dev only — used when 1 and 2 don't answer",
      ok: !production,
    },
  ];
  const spentPct = Math.min(100, Math.round((ledger.spentUsd / ledger.capUsd) * 100));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Live Demos</h1>
        <p className="text-muted-foreground mt-2">
          How garden_demo_render screenshots a demo&apos;s draft. Backends are tried in order; when none answers, the AI
          gets the browser-free file check instead.
        </p>
      </div>

      <div className="border border-black/10 dark:border-white/10 rounded-lg p-6" style={card}>
        <h3 className="text-lg font-semibold mb-4">Rendering</h3>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="font-mono text-muted-foreground">{row.label}</dt>
              <dd className={row.ok ? "" : "text-muted-foreground"}>{row.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="border border-black/10 dark:border-white/10 rounded-lg p-6 space-y-5" style={card}>
        <PlatformSettingSwitch
          settingKey="liveDemos.sandboxRender"
          label={spec.label}
          description={spec.description}
          initialValue={sandboxOn}
        />
        <div>
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-medium">Sandbox spend this month (UTC)</span>
            <span>
              {formatUsd(ledger.spentUsd)} of {formatUsd(ledger.capUsd)} · {ledger.sessions} session{ledger.sessions === 1 ? "" : "s"}
            </span>
          </div>
          <div className="mt-2 h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
            <div
              className={spentPct >= 90 ? "h-full bg-red-500" : spentPct >= 50 ? "h-full bg-amber-500" : "h-full bg-emerald-500"}
              style={{ width: `${spentPct}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            A hard wall: at the cap no new sandbox session starts until next month. You get an email at 50% and 90%,
            and once a day while the wall holds. Estimated from each session&apos;s own report (memory has a 1-minute
            minimum); the render base&apos;s snapshot storage (cents a month) isn&apos;t included.
          </p>
        </div>
        {ledger.recent.length > 0 && (
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="font-normal pb-1">When</th>
                <th className="font-normal pb-1">What</th>
                <th className="font-normal pb-1 text-right">Time</th>
                <th className="font-normal pb-1 text-right">Cost</th>
              </tr>
            </thead>
            <tbody>
              {ledger.recent.map((r, i) => (
                <tr key={`${r.at}-${i}`} className="border-t border-black/5 dark:border-white/5">
                  <td className="py-1">{new Date(r.at).toLocaleString()}</td>
                  <td className="py-1">
                    {r.purpose === "render-base" ? "Built the render browser" : "Rendered a draft"}
                    {r.outcome !== "ok" && <span className="text-red-600 dark:text-red-400"> · failed</span>}
                  </td>
                  <td className="py-1 text-right">{(r.durationMs / 1000).toFixed(1)} s</td>
                  <td className="py-1 text-right">
                    {formatUsd(r.costUsd)}
                    {r.estimated && <span className="text-muted-foreground"> est.</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
