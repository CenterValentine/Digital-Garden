/**
 * Live smoke for the Vercel Sandbox render backend (D25). Spends real money
 * (about a cent; a base rebuild ~1–2¢) and writes to the DEV database only.
 *
 *   DATABASE_URL=<local dev db> \
 *   DEMO_SANDBOX_TOKEN=<Vercel token or dg-sandboxes OIDC token> \
 *   DEMO_SANDBOX_TEAM_ID=team_… DEMO_SANDBOX_PROJECT_ID=prj_… \
 *   pnpm demos:sandbox:smoke
 *
 * The VM can't reach a localhost draft, so this renders a public page: it
 * proves the VM path, the ledger and the switch; the draft path itself is
 * the production smoke. Prints one line per check, never a token.
 */

import { prisma } from "../lib/database/client";
import { getPlatformSetting, setPlatformSetting } from "../lib/domain/platform-settings/service";
import {
  buildRenderBase,
  renderBaseState,
  renderInSandbox,
  sandboxRenderAvailability,
} from "../extensions/live-demos/server/sandbox-render";
import { sandboxSpendThisMonthUsd } from "../extensions/live-demos/server/sandbox-ledger";

let failures = 0;
function expect(ok: boolean, label: string, detail?: unknown) {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : `  [${JSON.stringify(detail)?.slice(0, 300)}]`}`);
}

const page = { url: "https://example.com/", width: 390, height: 844, fullPage: false, maxHeight: 4000, timeoutMs: 20_000 };

async function main() {
  const host = new URL(process.env.DATABASE_URL ?? "postgres://x@unset/x").hostname;
  if (host !== "localhost" && host !== "127.0.0.1") throw new Error("dev database only (DATABASE_URL must be localhost)");
  const owner = await prisma.user.findFirst({ where: { role: "owner" }, select: { id: true } });
  if (!owner) throw new Error("no owner user in the dev database");
  const before = await getPlatformSetting("liveDemos.sandboxRender");

  try {
    await setPlatformSetting("liveDemos.sandboxRender", false, owner.id);
    const off = await sandboxRenderAvailability();
    expect(!off.ok && /switched off/.test(off.reason ?? ""), "switched off → unavailable, says why", off);

    await setPlatformSetting("liveDemos.sandboxRender", true, owner.id);
    const on = await sandboxRenderAvailability();
    expect(on.ok, "switched on → available", on);

    const t0 = Date.now();
    await buildRenderBase();
    const state = await renderBaseState();
    expect(state === "ready", `the base is ready (${((Date.now() - t0) / 1000).toFixed(0)} s)`, state);

    const spentBefore = await sandboxSpendThisMonthUsd();
    const t1 = Date.now();
    const raw = await renderInSandbox(page, { userId: owner.id, demoId: owner.id });
    expect(raw.title === "Example Domain" && raw.status === 200 && (raw.screenshot?.length ?? 0) > 1000, `a render returns a screenshot (${((Date.now() - t1) / 1000).toFixed(1)} s)`, { title: raw.title, status: raw.status });

    const both = await Promise.all([renderInSandbox(page, { userId: owner.id, demoId: owner.id }), renderInSandbox(page, { userId: owner.id, demoId: owner.id })]);
    expect(both.every((r) => r.title === "Example Domain"), "two renders at once: each in its own VM, both succeed");

    const rows = await prisma.sandboxUsage.findMany({ where: { purpose: "demo-render", at: { gte: new Date(t1) } } });
    expect(rows.length === 3 && rows.every((r) => r.outcome === "ok"), "every render is in the ledger", rows.length);
    expect(rows.every((r) => !r.estimated && r.activeCpuMs !== null), "costs come from Vercel's own session reports", rows.map((r) => r.estimated));
    const perRender = rows.map((r) => r.costMicroUsd / 1_000_000);
    expect(perRender.every((c) => c > 0.001 && c < 0.005), `each render ≈ $0.002 (${perRender.map((c) => c.toFixed(4)).join(", ")})`);
    const spentAfter = await sandboxSpendThisMonthUsd();
    expect(spentAfter > spentBefore, "the month's spend went up by what the ledger says");

    await prisma.sandboxUsage.create({
      data: { purpose: "demo-render", durationMs: 0, memoryMb: 0, vcpus: 0, costMicroUsd: 5_000_000, outcome: "ok", estimated: true },
    });
    const walled = await sandboxRenderAvailability();
    expect(!walled.ok && /budget/.test(walled.reason ?? ""), "at the cap → no new session", walled);
  } finally {
    await prisma.sandboxUsage.deleteMany({ where: { costMicroUsd: 5_000_000, durationMs: 0 } });
    await setPlatformSetting("liveDemos.sandboxRender", before, owner.id);
    await prisma.$disconnect();
  }
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error("smoke crashed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
