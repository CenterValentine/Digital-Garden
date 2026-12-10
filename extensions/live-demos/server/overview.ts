/**
 * The Demos overview (LIVE-DEMOS-PLAN §6 "abuse visibility", L3): every demo
 * the user owns with a week of views and gateway outcomes, the most-refused
 * calls, the visitors most often rate-limited (hashed IPs, never raw), and
 * this month's sandbox spend. Read from `DemoEvent` only — no new table.
 */

import { prisma } from "@/lib/database/client";
import { effectiveDemoStatus } from "../lib/servability";
import { SANDBOX_MONTHLY_CAP_USD } from "../lib/sandbox-cost";
import type { DemosOverviewDto } from "../lib/api";
import { areDemosDisabled } from "./config";
import { runningWorkspacesUsd, sandboxSpendThisMonthUsd } from "./sandbox-ledger";

const REFUSED = ["denied", "limited", "error"];

export async function demosOverview(userId: string): Promise<DemosOverviewDto> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const demos = await prisma.demoPayload.findMany({
    where: { content: { ownerId: userId, deletedAt: null } },
    select: { contentId: true, slug: true, status: true, expiresAt: true, content: { select: { title: true } } },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  const ids = demos.map((d) => d.contentId);
  const titleOf = new Map(demos.map((d) => [d.contentId, d.content.title]));
  const recent = { demoId: { in: ids }, draft: false, at: { gte: weekAgo } };

  const [views, outcomes, refusals, limited, spent] = await Promise.all([
    ids.length ? prisma.demoEvent.groupBy({ by: ["demoId"], where: { ...recent, kind: "view" }, _count: { _all: true } }) : [],
    ids.length ? prisma.demoEvent.groupBy({ by: ["demoId", "outcome"], where: { ...recent, kind: "action" }, _count: { _all: true } }) : [],
    ids.length
      ? prisma.demoEvent.groupBy({
          by: ["demoId", "path", "outcome", "reason"],
          where: { ...recent, kind: "action", outcome: { in: REFUSED } },
          _count: { _all: true },
          orderBy: { _count: { id: "desc" } },
          take: 10,
        })
      : [],
    ids.length
      ? prisma.demoEvent.groupBy({
          by: ["ipHash", "demoId"],
          where: { ...recent, outcome: "limited", ipHash: { not: null } },
          _count: { _all: true },
          orderBy: { _count: { id: "desc" } },
          take: 10,
        })
      : [],
    Promise.all([sandboxSpendThisMonthUsd(), runningWorkspacesUsd()])
      .then(([done, running]) => done + running)
      .catch(() => 0),
  ]);

  const viewsBy = new Map<string, number>(views.map((v): [string, number] => [v.demoId, v._count._all]));
  const actionsBy = new Map<string, { ok: number; denied: number; limited: number; error: number }>();
  for (const row of outcomes) {
    const entry = actionsBy.get(row.demoId) ?? { ok: 0, denied: 0, limited: 0, error: 0 };
    if (row.outcome in entry) entry[row.outcome as keyof typeof entry] += row._count._all;
    actionsBy.set(row.demoId, entry);
  }
  const now = new Date();
  return {
    demos: demos.map((d) => ({
      contentId: d.contentId,
      title: d.content.title,
      slug: d.slug,
      effectiveStatus: effectiveDemoStatus(d, now),
      views7d: viewsBy.get(d.contentId) ?? 0,
      actions7d: actionsBy.get(d.contentId) ?? { ok: 0, denied: 0, limited: 0, error: 0 },
    })),
    topRefusals: refusals.map((r) => ({
      demoTitle: titleOf.get(r.demoId) ?? "?",
      action: r.path ?? "",
      outcome: r.outcome,
      reason: r.reason ?? "",
      count: r._count._all,
    })),
    topLimitedVisitors: limited.map((r) => ({
      ipHash: (r.ipHash ?? "").slice(0, 8),
      demoTitle: titleOf.get(r.demoId) ?? "?",
      count: r._count._all,
    })),
    sandboxSpend: { spentUsd: spent, capUsd: SANDBOX_MONTHLY_CAP_USD },
    demosDisabled: areDemosDisabled(),
  };
}
