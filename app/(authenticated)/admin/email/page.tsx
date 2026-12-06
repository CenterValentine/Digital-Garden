/**
 * Admin — Email
 *
 * Shows whether outbound email is configured in THIS environment and sends
 * a test message to the signed-in owner. Server component: the config is
 * read here so the API key never reaches the client (only "present: yes/no").
 */

import { getSurfaceStyles } from "@/lib/design/system";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { readEmailConfig } from "@/lib/infrastructure/email";
import { TestEmailPanel } from "@/components/admin/TestEmailPanel";

export const dynamic = "force-dynamic";

export default async function AdminEmailPage() {
  const session = await requireRole("owner");
  const config = readEmailConfig();
  const environment = process.env.VERCEL_ENV ?? "local";
  const glass0 = getSurfaceStyles("glass-0");

  const rows: Array<{ label: string; value: string; ok: boolean }> = [
    { label: "Environment", value: environment, ok: true },
    {
      label: "RESEND_API_KEY",
      value: config.apiKeyPresent ? "Set" : "Not set — sends are skipped here",
      ok: config.apiKeyPresent,
    },
    {
      label: "EMAIL_FROM",
      value: config.from ?? "Not set — sends are skipped here",
      ok: config.from !== null,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Email</h1>
        <p className="text-muted-foreground mt-2">
          Outbound email through Resend. A test message goes to your own
          address only.
        </p>
      </div>

      <div
        className="border border-black/10 dark:border-white/10 rounded-lg p-6"
        style={{
          background: glass0.background,
          backdropFilter: glass0.backdropFilter,
        }}
      >
        <h3 className="text-lg font-semibold mb-4">Configuration</h3>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="font-mono text-muted-foreground">{row.label}</dt>
              <dd className={row.ok ? "" : "text-amber-600 dark:text-amber-400"}>
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <TestEmailPanel
        recipient={session.user.email}
        configured={config.configured}
      />
    </div>
  );
}
