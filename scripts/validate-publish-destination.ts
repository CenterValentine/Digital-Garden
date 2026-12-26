/**
 * Gate: a published item gets an address people can open.
 *
 *   pnpm publishing:destination:check
 *
 * Pins lib/domain/tenancy/site-address.ts, and that the write routes take the
 * site from the section. A section and an item on different sites is live
 * nowhere: public pages look both up by one site.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { summarize, type SiteMapArticle, type SiteMapSection } from "../extensions/publishing/lib/site-map";
import { rendersSitePages, sectionPath, siteOrigin } from "../lib/domain/tenancy/site-address";

const ROOT = path.resolve(__dirname, "..");
let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`  ✓ ${name}`);
}

const base = {
  slug: "learn",
  hosts: [] as { host: string; isPrimary: boolean }[],
  requestHost: "thinketh.is",
  platformDomain: "thinketh.is",
  multitenant: true,
};

check("a site without its own host uses its platform subdomain", () => {
  assert.equal(siteOrigin(base), "https://learn.thinketh.is");
});
check("the primary host wins over older hosts and the subdomain", () => {
  const hosts = [{ host: "a.org", isPrimary: false }, { host: "b.org", isPrimary: true }];
  assert.equal(siteOrigin({ ...base, hosts }), "https://b.org");
});
check("the host you are on wins when it serves the site", () => {
  const hosts = [{ host: "a.org", isPrimary: false }, { host: "b.org", isPrimary: true }];
  assert.equal(siteOrigin({ ...base, hosts, requestHost: "A.org" }), "https://a.org");
});
check("the platform apex is never a site's address", () => {
  const hosts = [{ host: "thinketh.is", isPrimary: true }];
  assert.equal(siteOrigin({ ...base, hosts }), "https://learn.thinketh.is");
});
check("local development keeps http and the port", () => {
  assert.equal(
    siteOrigin({ ...base, platformDomain: "localhost", requestHost: "localhost:3015" }),
    "http://learn.localhost:3015",
  );
});
check("a single-site install, or a site with no host, stays on the current origin", () => {
  assert.equal(siteOrigin({ ...base, multitenant: false }), "");
  assert.equal(siteOrigin({ ...base, platformDomain: null }), "");
});

check("a section's path includes its parents", () => {
  const paths = new Map([
    ["1", { slug: "guides", parentId: null }],
    ["2", { slug: "field-guide", parentId: "1" }],
  ]);
  assert.equal(sectionPath("1", paths), "/guides");
  assert.equal(sectionPath("2", paths), "/guides/field-guide");
});
check("a missing parent or a loop has no path", () => {
  assert.equal(sectionPath("2", new Map([["2", { slug: "x", parentId: "gone" }]])), null);
  assert.equal(
    sectionPath("1", new Map([["1", { slug: "a", parentId: "2" }], ["2", { slug: "b", parentId: "1" }]])),
    null,
  );
});
check("Site Pages render on the personal site only", () => {
  assert.equal(rendersSitePages({ isPersonal: true, slug: "david" }), true);
  assert.equal(rendersSitePages({ isPersonal: false, slug: "learn" }), false);
});

check("every route that sets an item's or a path's section resolves the site from it", () => {
  for (const [file, call] of [
    ["app/api/publishing/items/route.ts", "resolveSectionTenantId(session.user.id, pathId, tenantId)"],
    ["app/api/publishing/paths/route.ts", "resolveSectionTenantId(session.user.id, parentId, tenantId)"],
    ["app/api/publishing/items/[id]/route.ts", "await resolveSectionTenantId("],
  ]) {
    assert.ok(readFileSync(path.join(ROOT, file), "utf8").includes(call), `${file} must call ${call}`);
  }
});

check("moving an article redirects its old address, and nothing new hides behind a redirect", () => {
  const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
  const move = read("app/api/publishing/items/[id]/route.ts");
  assert.ok(move.includes("await leaveRedirect(tx,") && move.includes("await clearRedirectFrom(tx,"));
  assert.ok(read("app/api/publishing/items/route.ts").includes("await clearRedirectFrom(tx,"));
  assert.ok(read("app/api/publishing/paths/route.ts").includes("await clearRedirectFrom(tx,"));
});

check("renaming a section redirects its old address and refuses a taken one", () => {
  const rename = readFileSync(path.join(ROOT, "app/api/publishing/paths/[id]/route.ts"), "utf8");
  for (const call of ["await leaveRedirect(tx,", "await clearRedirectFrom(tx,", "await sectionAt("]) {
    assert.ok(rename.includes(call), `paths/[id]/route.ts must call ${call}`);
  }
});

check("public pages look for content before redirects, through one lookup", () => {
  const render = readFileSync(path.join(ROOT, "lib/domain/tenancy/public-render.ts"), "utf8");
  const page = render.slice(render.indexOf("export async function resolvePublicPage"));
  const redirect = page.indexOf("await resolveRedirect(");
  assert.ok(redirect > page.lastIndexOf("await findItem()") && redirect > page.indexOf("await resolvePublicPath("));
  for (const route of ["app/(public)/[...path]/page.tsx", "app/u/[slug]/[...path]/page.tsx"]) {
    const source = readFileSync(path.join(ROOT, route), "utf8");
    assert.ok(source.includes("resolvePublicPage(") && !source.includes("publicPathRedirect"), route);
  }
});

check("the site map counts by status, nested sections included", () => {
  const article = (state: string, publicUrl: string | null = "/x") =>
    ({ id: "", contentNodeId: "", title: "", slug: "", state, publicUrl }) as SiteMapArticle;
  const section = (articles: SiteMapArticle[], sections: SiteMapSection[] = []): SiteMapSection => ({
    id: "s", parentId: null, title: "", slug: "s", description: null, publicUrl: "/s", sections, articles,
  });
  assert.equal(summarize(section([])), "Empty");
  assert.equal(
    summarize(section([article("published"), article("draft")], [section([article("published"), article("published", null)])])),
    "2 live, 1 draft, 1 not reachable",
  );
});

console.log(`publish destination: ${checks} checks passed`);
