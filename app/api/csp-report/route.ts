/**
 * Where browsers report what the published-page policy would have blocked
 * (lib/domain/platform/published-policy.ts). Anonymous by nature, so it stores
 * nothing: a report becomes one log line, without the visitor's address or the
 * query string, and the rest are dropped past a small per-minute limit.
 */
import { logger } from "@/lib/core/logger";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import type { NextRequest } from "next/server";

const MAX_BYTES = 8_192;
const MAX_PER_MINUTE = 60;
let windowStartedAt = 0;
let logged = 0;

function withinLimit(): boolean {
  const now = Date.now();
  if (now - windowStartedAt > 60_000) {
    windowStartedAt = now;
    logged = 0;
  }
  logged += 1;
  return logged <= MAX_PER_MINUTE;
}

/** An address without its query, or a keyword such as "inline". */
function shortAddress(value: unknown): string {
  return typeof value === "string" ? value.split(/[?#]/)[0]!.slice(0, 200) : "";
}

export async function POST(request: NextRequest) {
  const done = new Response(null, { status: 204 });
  if (!withinLimit()) return done;
  const text = await request.text().catch(() => "");
  if (!text || text.length > MAX_BYTES) return done;

  let report: Record<string, unknown> | undefined;
  try {
    report = (JSON.parse(text) as { "csp-report"?: Record<string, unknown> })?.["csp-report"];
  } catch {
    return done;
  }
  if (!report || typeof report !== "object") return done;
  const found = report;

  return withRouteTrace(request, { route: "/api/csp-report" }, async () => {
    logger.warn({
      layer: "route",
      event: "csp:violation",
      summary: "a published page tried something its policy would block",
      attrs: {
        directive: shortAddress(found["effective-directive"] ?? found["violated-directive"]),
        blocked: shortAddress(found["blocked-uri"]),
        page: shortAddress(found["document-uri"]),
        source: shortAddress(found["source-file"]),
      },
    });
    return done;
  });
}
