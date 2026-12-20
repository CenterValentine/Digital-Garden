// A user's default local calendar: the "Local calendars" connection and its
// primary "Personal" source, created on first use.
//
// This used to be find-then-create with nothing to stop two requests from both
// finding nothing. The calendar settings page fires `connections` and
// `bootstrap` in parallel, and both end up here, so a brand-new user could be
// left with two "Personal" calendars (and two "Local calendars" connections).
// The color census caught it as a switch that appeared on some runs and not
// others.
//
// There is no unique constraint to catch the loser (prisma/ is owner-protected
// and a duplicate may already exist in prod), so the two calls are serialized
// per user with a transaction-scoped advisory lock instead. The lock is held
// only for the find-or-create and is released at commit.
//
// Prisma-only on purpose: `service.ts` cannot load under plain tsx, so the
// smoke that pins this (`calendar:ensure-default:smoke`) imports this module.

import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";

export const DEFAULT_LOCAL_SOURCE_COLOR = "#2563EB";

async function getOrCreateLocalConnection(userId: string, db: Prisma.TransactionClient) {
  const existing = await db.calendarConnection.findFirst({
    where: { userId, provider: "local" },
  });
  if (existing) return existing;
  return db.calendarConnection.create({
    data: { userId, provider: "local", displayName: "Local calendars" },
  });
}

export async function ensureDefaultLocalCalendar(userId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`calendar-local:${userId}`}))`;
    const connection = await getOrCreateLocalConnection(userId, tx);
    let source = await tx.calendarSource.findFirst({
      where: { userId, connectionId: connection.id, syncMode: "local" },
    });
    if (!source) {
      source = await tx.calendarSource.create({
        data: {
          userId,
          connectionId: connection.id,
          title: "Personal",
          color: DEFAULT_LOCAL_SOURCE_COLOR,
          visible: true,
          isReadOnly: false,
          isPrimary: true,
          syncMode: "local",
        },
      });
    }
    return { connection, source };
  });
}
