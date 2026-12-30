/**
 * The shell every theme route shares: signed in, same origin for writes, and a
 * ThemeError answered in its own words.
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { getCurrentSession } from "@/lib/infrastructure/auth/middleware";
import { ThemeError } from "./store";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status });

export function themeRoute(req: NextRequest, route: string, run: (userId: string) => Promise<unknown>) {
  return withRouteTrace(req, { route }, async () => {
    // Published sites sit on subdomains, which the browser counts as the same
    // site and would send the session cookie from. Only the app itself writes.
    const from = req.headers.get("sec-fetch-site");
    if (req.method !== "GET" && from && from !== "same-origin" && from !== "none") {
      return fail("Change themes from your garden.", 403);
    }
    const session = await getCurrentSession();
    if (!session) return fail("Sign in to your garden first.", 401);
    try {
      return NextResponse.json({ success: true, data: (await run(session.user.id)) ?? null });
    } catch (error) {
      if (error instanceof ThemeError) return fail(error.message, error.status);
      if (error instanceof z.ZodError) return fail(error.issues[0]?.message ?? "That wasn't understood.", 400);
      if (error instanceof SyntaxError) return fail("That wasn't understood.", 400);
      throw error;
    }
  });
}

export const uuid = z.uuid();

/** A site or theme id from the address. A non-UUID would make the database throw. */
export function readId(value: unknown): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw new ThemeError("That wasn't found.", 404);
  return parsed.data;
}
