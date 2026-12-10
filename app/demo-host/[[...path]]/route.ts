/**
 * Live Demo host. `proxy.ts` rewrites every request on `*.<LIVE_DEMOS_ORIGIN>`
 * here, and 404s this path on every other host. `serveDemoRequest` checks the
 * Host header again, so the route can't serve demo files on DG's origin.
 */

import { serveDemoRequest } from "@/extensions/live-demos/server/host";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return serveDemoRequest(request);
}

export async function HEAD(request: Request): Promise<Response> {
  return serveDemoRequest(request);
}

export async function POST(request: Request): Promise<Response> {
  return serveDemoRequest(request);
}
