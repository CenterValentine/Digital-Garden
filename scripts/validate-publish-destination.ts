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
import {
  addressHolder,
  newSectionTitles,
  parentRename,
  planLocation,
  readTypedPath,
  siteForLink,
  withFreeName,
  type Placement,
} from "../extensions/publishing/lib/location";
import { slugify, tidyAddressName, tidyPath } from "../extensions/publishing/lib/slug";
import { summarize, type SiteMapArticle, type SiteMapSection, type SiteMapSite } from "../extensions/publishing/lib/site-map";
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
  for (const call of ["await leaveRedirect(tx,", "await clearRedirectFrom(tx,", "await sectionAddressConflict(", "await isInsideSection("]) {
    assert.ok(rename.includes(call), `paths/[id]/route.ts must call ${call}`);
  }
});

check("sections and live articles are checked against each other wherever an address is taken", () => {
  for (const [file, call] of [
    ["app/api/publishing/items/route.ts", "await addressConflict("],
    ["app/api/publishing/items/[id]/route.ts", "await addressConflict("],
    ["app/api/publishing/items/[id]/publish/route.ts", "await addressConflict("],
    ["app/api/publishing/items/[id]/validate/route.ts", "await addressConflict("],
    ["app/api/publishing/scheduled-publish/route.ts", "await addressConflict("],
    ["app/api/publishing/paths/route.ts", "await sectionAddressConflict("],
  ]) {
    assert.ok(readFileSync(path.join(ROOT, file), "utf8").includes(call), `${file} must call ${call}`);
  }
  const helpers = readFileSync(path.join(ROOT, "lib/domain/tenancy/publish-destination.ts"), "utf8");
  for (const name of ["addressConflict", "sectionAddressConflict"]) {
    const start = helpers.indexOf(`export async function ${name}(`);
    const body = helpers.slice(start, helpers.indexOf("\n}\n", start));
    assert.ok(body.includes("publicItem.findFirst") && body.includes("publicPath.findFirst"), `${name} must look at both`);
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
  assert.equal(summarize(section([], [section([])])), "1 section");
  assert.equal(
    summarize(section([article("published"), article("draft")], [section([article("published"), article("published", null)])])),
    "2 live, 1 draft, 1 not reachable",
  );
});

// The Location map and path field. /writing/essays, with articles in both.
const art = (id: string, state = "published"): SiteMapArticle =>
  ({ id, contentNodeId: id, title: id, slug: id, state, publicUrl: "/x" }) as SiteMapArticle;
const sec = (id: string, parentId: string | null, articles: SiteMapArticle[], sections: SiteMapSection[] = []) =>
  ({ id, parentId, title: id[0].toUpperCase() + id.slice(1), slug: id, description: null, publicUrl: null, sections, articles }) as SiteMapSection;
const essays = sec("essays", "writing", [art("slow-web")], [sec("long", "essays", [])]);
const garden: SiteMapSite = {
  id: "g", name: "Garden", publicUrl: "https://garden.example", connected: true, pendingHosts: [],
  sections: [sec("writing", null, [art("notes"), art("half-done", "draft")], [essays]), sec("recipes", null, [])],
};
const ARTICLE = { kind: "article" } as const;
const SECTION = { kind: "section" } as const;
const at = (parentId: string | null, add: string[], end: string | null): Placement => ({ siteId: "g", parentId, add, end });

check("a path is tidied as it is typed", () => {
  assert.equal(tidyPath("Writing/On Keeping Notes "), "/writing/on-keeping-notes-");
  assert.equal(tidyPath("https://garden.example/writing/essays?x=1#top"), "/writing/essays");
  assert.equal(tidyPath("garden.example/writing"), "/writing");
  assert.equal(tidyPath("http://learn.localhost:3015/a"), "/a");
  assert.equal(tidyPath("//Café  Crème--x/"), "/cafe-creme-x/");
  assert.equal(tidyPath(""), "/");
  assert.equal(tidyAddressName("Creating a new site"), "creating-a-new-site");
  assert.equal(tidyAddressName("https://My Recipes.thinketh.is/a"), "my-recipes");
  assert.equal(tidyAddressName(" -Café & Co "), "cafe-co-");
  assert.equal(slugify("Soil - the café"), "soil-the-cafe");
});
check("a typed path that exists means inside it; the rest is new", () => {
  assert.deepEqual(readTypedPath(garden, "/writing", SECTION), at("writing", [], null));
  assert.deepEqual(readTypedPath(garden, "writing/essays", ARTICLE), at("essays", [], null));
  assert.deepEqual(readTypedPath(garden, "/writing/2026/january", SECTION), at("writing", ["2026"], "january"));
  assert.deepEqual(readTypedPath(garden, "/writing/essays/soil", ARTICLE), at("essays", [], "soil"));
  assert.deepEqual(readTypedPath(garden, "/guides", ARTICLE), at(null, ["guides"], null));
  assert.deepEqual(readTypedPath(garden, "/writing/2026/", ARTICLE), at("writing", ["2026"], null));
  assert.deepEqual(newSectionTitles(["a-b", "c"], "Named"), ["A b", "Named"]);
});
check("a section being moved is not in its own way, and can't go inside itself", () => {
  const moving = { kind: "section", id: "essays" } as const;
  assert.deepEqual(readTypedPath(garden, "/writing/essays", moving), at("writing", [], "essays"));
  assert.equal(planLocation(garden, at("writing", [], "essays"), moving, "").ok, true);
  const inside = readTypedPath(garden, "/writing/essays/more", moving);
  assert.match(planLocation(garden, inside, moving, "").error ?? "", /inside itself/);
});
check("sections and live articles can't share an address; drafts only block articles", () => {
  assert.equal(addressHolder(garden, "writing", "essays", ARTICLE)?.kind, "section");
  assert.equal(addressHolder(garden, "writing", "notes", SECTION)?.kind, "article");
  assert.equal(addressHolder(garden, "writing", "half-done", SECTION), null);
  assert.equal(addressHolder(garden, "writing", "half-done", ARTICLE)?.kind, "article");
  assert.equal(addressHolder(garden, "writing", "notes", { kind: "article", id: "notes" }), null);
  const clash = planLocation(garden, at("writing", [], null), ARTICLE, "essays");
  assert.equal(clash.ok, false);
  assert.equal(clash.free, "essays-2");
  assert.equal(planLocation(garden, withFreeName(at("writing", [], null), "essays-2"), ARTICLE, "essays").path, "/writing/essays-2");
  // A new section on the way meets a live article.
  assert.equal(planLocation(garden, at("writing", ["notes"], "x"), SECTION, "").ok, false);
});
check("an article needs a section, and a near miss offers the one that exists", () => {
  assert.equal(planLocation(garden, at(null, [], null), ARTICLE, "soil").ok, false);
  assert.equal(planLocation(garden, at(null, ["guides"], null), ARTICLE, "soil").ok, true);
  assert.equal(planLocation(garden, at("writing", ["essay"], null), ARTICLE, "soil").similar?.id, "essays");
  assert.equal(planLocation(garden, at("writing", ["2026"], null), ARTICLE, "soil").similar, null);
});
check("changing one middle part offers to rename the section it belongs to", () => {
  const offer = parentRename(garden, "essays", ["journal", "essays"]);
  assert.equal(offer?.section.id, "writing");
  assert.equal(offer?.slug, "journal");
  assert.equal(offer?.articles, 2);
  assert.equal(parentRename(garden, "essays", ["recipes", "essays"]), null);
  assert.equal(parentRename(garden, "essays", ["journal", "photos"]), null);
  assert.equal(parentRename(garden, "essays", ["writing", "essay"]), null);
  assert.equal(parentRename(garden, "long", ["writing", "pieces", "long"])?.section.id, "essays");
  assert.equal(parentRename(garden, "long", ["journal", "pieces", "long"]), null);
});
check("a pasted link chooses its site", () => {
  assert.equal(siteForLink([garden], "https://garden.example/writing")?.id, "g");
  assert.equal(siteForLink([garden], "garden.example.org/writing"), null);
  assert.equal(siteForLink([{ ...garden, publicUrl: "" }], "/writing"), null);
});

console.log(`publish destination: ${checks} checks passed`);
