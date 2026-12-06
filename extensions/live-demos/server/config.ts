/**
 * Deployment-level Live Demos configuration.
 *
 * The demo origin is an ENV var, not a per-user setting: it only works when
 * DNS for `*.<origin>` points at THIS deployment, which is a deployment fact.
 * A value someone could type into Settings without the DNS behind it would
 * just be a broken link generator. Settings shows it read-only.
 *
 * - `LIVE_DEMOS_ORIGIN`: `notetrellis.com` in production; `demos.localhost` in
 *   dev (browsers resolve every `*.localhost` to 127.0.0.1, so no DNS needed).
 *   Unset → the feature is off and no host is a demo host.
 * - `LIVE_DEMOS_DISABLED=1`: the global kill switch. Every public demo shows
 *   its ended page; owners can still preview drafts.
 */

import { normalizeDemoOrigin } from "../lib/host";

export function getDemoOrigin(): string {
  return normalizeDemoOrigin(process.env.LIVE_DEMOS_ORIGIN);
}

export function areDemosDisabled(): boolean {
  return process.env.LIVE_DEMOS_DISABLED === "1";
}

/** Local origins have no TLS certificate, so their links use http. */
export function demoOriginIsSecure(origin: string = getDemoOrigin()): boolean {
  return !(origin === "localhost" || origin.endsWith(".localhost"));
}

/**
 * The port local dev serves on, so `*.demos.localhost` links include it.
 * Taken from the request's own Host when given: `pnpm dev -wt` serves on the
 * first free port without setting PORT, so the env alone can name the wrong one.
 */
export function demoOriginPort(request?: Request): string {
  if (demoOriginIsSecure()) return "";
  const fromHost = request?.headers.get("host")?.match(/:(\d+)$/)?.[1];
  return `:${fromHost || process.env.PORT || "3015"}`;
}
