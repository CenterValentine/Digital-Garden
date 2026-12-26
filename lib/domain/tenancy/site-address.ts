/**
 * Where a site and its sections live on the web. Pure and client-safe: the
 * queries are in publish-destination.ts, the gate is
 * scripts/validate-publish-destination.ts (`pnpm publishing:destination:check`).
 */

export interface SiteHost {
  host: string;
  isPrimary: boolean;
}

export interface SiteOriginInput {
  slug: string;
  /** Verified hosts only: an unverified host does not route. */
  hosts: readonly SiteHost[];
  /** The Host header of the request asking, port included. */
  requestHost: string | null;
  platformDomain: string | null;
  multitenant: boolean;
}

export interface PathNode {
  slug: string;
  parentId: string | null;
}

function isLocalHost(host: string): boolean {
  return host === "localhost" || host.endsWith(".localhost");
}

/**
 * The origin a site is reached at. Prefers the host the owner is already on
 * when it serves this site (both of the owner's domains stay right), then the
 * primary host, then any host, then `<slug>.<platform domain>`.
 *
 * "" means "the origin you are on": a single-site install has no host per site.
 */
export function siteOrigin(input: SiteOriginInput): string {
  if (!input.multitenant) return "";
  const [requestName = "", port] = (input.requestHost ?? "").toLowerCase().split(":");
  // The platform domain never serves a tenant, even with a leftover host row (proxy.ts).
  const hosts = input.hosts.filter((h) => h.host !== input.platformDomain);
  const host =
    hosts.find((h) => h.host === requestName)?.host ??
    hosts.find((h) => h.isPrimary)?.host ??
    hosts[0]?.host ??
    (input.platformDomain ? `${input.slug}.${input.platformDomain}` : null);
  if (!host) return "";
  return isLocalHost(host) ? `http://${host}${port ? `:${port}` : ""}` : `https://${host}`;
}

/** A section's full path, parents included ("/guides/field-guide"). Null if a parent is missing. */
export function sectionPath(id: string, paths: ReadonlyMap<string, PathNode>): string | null {
  const slugs: string[] = [];
  const seen = new Set<string>();
  let current: string | null = id;
  while (current) {
    const node: PathNode | undefined = paths.get(current);
    if (!node || seen.has(current)) return null;
    seen.add(current);
    slugs.unshift(node.slug);
    current = node.parentId;
  }
  return `/${slugs.join("/")}`;
}

/**
 * Whether Site Pages render on a site. Today they are the personal site's
 * hand-built pages; the public catch-all uses this same check, so the settings
 * screen cannot offer a page the site won't show.
 */
export function rendersSitePages(site: { isPersonal: boolean; slug: string }): boolean {
  return site.isPersonal && site.slug === "david";
}
