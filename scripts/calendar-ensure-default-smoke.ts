/**
 * Smoke test: a new user's simultaneous first calendar requests all get the one
 * default local calendar.
 *
 * Found by the color census: the calendar settings page fires `connections` and
 * `bootstrap` in parallel and both call ensureDefaultLocalCalendar, a
 * find-then-create with no uniqueness. A fresh user could end up with two
 * "Personal" calendars (the page showed an extra Visible switch on some runs).
 *
 * DB-backed (local Docker Postgres only): needs DATABASE_URL; the package script
 * passes `--env-file=.env.local`. Uses a throwaway user, removed afterwards.
 * Imports ensure-default.ts directly because service.ts cannot load under tsx.
 *
 * Run: pnpm calendar:ensure-default:smoke
 */

import { prisma } from "../lib/database/client";
import { ensureDefaultLocalCalendar } from "../extensions/calendar/server/ensure-default";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? "✓" : "✖"} ${label}${
      ok ? "" : `\n      got:  ${JSON.stringify(actual)}\n      want: ${JSON.stringify(expected)}`
    }`,
  );
}

async function main() {
  const host = new URL(process.env.DATABASE_URL ?? "").hostname;
  if (!["localhost", "127.0.0.1", "::1", "postgres"].includes(host)) {
    throw new Error(`refusing to create a throwaway user on ${host}; this smoke writes only to a local database`);
  }

  console.log("\nA new user's simultaneous first requests get ONE default calendar");
  const stamp = Date.now();
  const fresh = await prisma.user.create({
    data: {
      username: `calendar_race_${stamp}`,
      email: `calendar-race-${stamp}@test.local`,
      role: "member",
    },
  });
  try {
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => ensureDefaultLocalCalendar(fresh.id)),
    );
    check("eight simultaneous calls all succeed", results.map((r) => r.status), Array(8).fill("fulfilled"));
    const sourceIds = new Set(results.flatMap((r) => (r.status === "fulfilled" ? [r.value.source.id] : [])));
    check("…and all return the same source", sourceIds.size, 1);
    check(
      "…and exactly one local connection exists",
      await prisma.calendarConnection.count({ where: { userId: fresh.id, provider: "local" } }),
      1,
    );
    check(
      "…and exactly one local source exists",
      await prisma.calendarSource.count({ where: { userId: fresh.id, syncMode: "local" } }),
      1,
    );

    console.log("\nA later call is a read: it neither creates nor changes anything");
    const again = await ensureDefaultLocalCalendar(fresh.id);
    check("returns the same source", again.source.id, [...sourceIds][0]);
    check(
      "…without adding rows",
      await prisma.calendarSource.count({ where: { userId: fresh.id } }),
      1,
    );
  } finally {
    await prisma.user.delete({ where: { id: fresh.id } });
  }

  console.log(`\ncalendar-ensure-default smoke: ${failures === 0 ? "PASS" : `FAIL (${failures})`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
