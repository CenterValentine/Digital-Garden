/**
 * Slug → current release lookups for the demo host, cached briefly per
 * server instance. Every public request needs one, and publishing is rare.
 *
 * The TTL bounds staleness on OTHER instances (Fluid Compute may run several);
 * the instance that published forgets the slug immediately. Expiry and pause
 * are re-evaluated on every request from the cached row, so a demo that
 * expires mid-TTL still stops at its expiry instant.
 */

import type { ResolvedAction } from "../lib/actions";
import type { ResolvedHook } from "../lib/outbound";
import type { DemoSettings } from "../lib/demo-settings";

export const DEMO_CACHE_TTL_MS = 15_000;

export interface CachedDemo {
  contentId: string;
  ownerId: string;
  status: string;
  expiresAt: Date | null;
  currentReleaseId: string | null;
  manifest: Record<string, { key: string; contentType: string; size: number }> | null;
  /** The current release's frozen actions (L3); empty when it declared none. */
  actions: ResolvedAction[];
  /** The current release's frozen hooks (L4). */
  hooks: ResolvedHook[];
  /** Live switches (actions on/off) — settings, not the release. */
  settings: DemoSettings;
  slug: string;
}

const cache = new Map<string, { at: number; value: CachedDemo | null }>();

export function readDemoSlug(slug: string, now = Date.now()): CachedDemo | null | undefined {
  const hit = cache.get(slug);
  if (!hit) return undefined;
  if (now - hit.at > DEMO_CACHE_TTL_MS) {
    cache.delete(slug);
    return undefined;
  }
  return hit.value;
}

export function rememberDemoSlug(slug: string, value: CachedDemo | null, now = Date.now()): void {
  if (cache.size > 2000) cache.clear();
  cache.set(slug, { at: now, value });
}

export function forgetDemoSlug(slug: string): void {
  cache.delete(slug);
}
