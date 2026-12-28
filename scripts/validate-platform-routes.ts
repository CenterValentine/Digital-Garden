/**
 * Gate: thinketh.is marketing routes stay on the platform apex.
 *
 *   pnpm platform:routes:check
 *
 * Pins lib/domain/platform/routes.ts and the structural rule behind it: a
 * marketing page must NOT exist as a top-level `app/<page>` route, because a
 * top-level route shadows the tenant catch-all on every host
 * (davidvalentine.org/about would become Thinketh's About; it served the
 * NoteTrellis contact page at /contact before this rule).
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { showsThinkethColophon, siteShowsCredit } from "../lib/domain/platform/site-brand";
import {
  PLATFORM_INTERNAL_PREFIX,
  PLATFORM_PAGES,
  PLATFORM_REDIRECTS,
  decidePlatformRoute,
} from "../lib/domain/platform/routes";

const APEX = "thinketh.is";
const ROOT = path.resolve(__dirname, "..");
let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`  ✓ ${name}`);
}

console.log("platform routes");

check("every platform page rewrites on the apex", () => {
  for (const page of PLATFORM_PAGES) {
    assert.deepEqual(decidePlatformRoute(APEX, page, APEX), { rewrite: `${PLATFORM_INTERNAL_PREFIX}${page}` }, page);
    assert.deepEqual(decidePlatformRoute(APEX, `${page}/`, APEX), { rewrite: `${PLATFORM_INTERNAL_PREFIX}${page}` }, `${page}/`);
  }
});

check("other hosts pass through untouched (personal site, tenant subdomain, www, lookalikes)", () => {
  for (const host of ["davidvalentine.org", "yourname.thinketh.is", "www.thinketh.is", "thinketh.is.evil.io", "evilthinketh.is", null]) {
    for (const page of [...PLATFORM_PAGES, ...Object.keys(PLATFORM_REDIRECTS)]) {
      assert.equal(decidePlatformRoute(host, page, APEX), null, `${host} ${page}`);
    }
  }
});

check("superseded NoteTrellis pages redirect on the apex only", () => {
  for (const [from, to] of Object.entries(PLATFORM_REDIRECTS)) {
    assert.deepEqual(decidePlatformRoute(APEX, from, APEX), { redirect: to });
  }
  assert.deepEqual(decidePlatformRoute(APEX, "/features", APEX), { redirect: "/#contents" });
  assert.deepEqual(decidePlatformRoute(APEX, "/notes-system", APEX), { redirect: "/about" });
});

check("the internal prefix is refused on every host", () => {
  for (const host of [APEX, "davidvalentine.org", "yourname.thinketh.is", null]) {
    for (const p of ["/platform", "/platform/about", "/platform/pricing/x"]) {
      assert.deepEqual(decidePlatformRoute(host, p, APEX), { notFound: true }, `${host} ${p}`);
    }
  }
  // …but a path that merely starts with the letters is not the prefix.
  assert.equal(decidePlatformRoute("davidvalentine.org", "/platforms", APEX), null);
});

check("the home page and the app are never rewritten", () => {
  for (const p of ["/", "/sign-in", "/sign-up", "/content", "/u/david", "/about/team", "/pricing/extra"]) {
    assert.equal(decidePlatformRoute(APEX, p, APEX), null, p);
  }
});

check("with no PLATFORM_DOMAIN (self-hosted), nothing is rewritten", () => {
  for (const page of PLATFORM_PAGES) {
    assert.equal(decidePlatformRoute("localhost", page, undefined), null);
  }
});

check("no platform page exists as a top-level app route (it would shadow tenant pages on every host)", () => {
  for (const page of [...PLATFORM_PAGES, ...Object.keys(PLATFORM_REDIRECTS)]) {
    const shadow = path.join(ROOT, "app", page.slice(1), "page.tsx");
    assert.ok(!existsSync(shadow), `app${page}/page.tsx exists — move it under app/platform${page}/`);
  }
});

check("every platform page has its app/platform route", () => {
  for (const page of PLATFORM_PAGES) {
    const target = path.join(ROOT, "app", "platform", page.slice(1), "page.tsx");
    assert.ok(existsSync(target), `missing app/platform${page}/page.tsx`);
  }
});

check("every app/platform page is listed in PLATFORM_PAGES (else it is unreachable)", () => {
  const dir = path.join(ROOT, "app", "platform");
  const listed = new Set<string>(PLATFORM_PAGES);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !existsSync(path.join(dir, entry.name, "page.tsx"))) continue;
    assert.ok(listed.has(`/${entry.name}`), `app/platform/${entry.name}/page.tsx exists but "/${entry.name}" is not in PLATFORM_PAGES`);
  }
});

check("'Grown in thinketh' shows on free sites only (D1)", () => {
  const c = (host: string | null, viaSubpath = false, platformDomain: string | null = APEX) =>
    showsThinkethColophon({ host, viaSubpath, platformDomain });
  assert.equal(c(`maya.${APEX}`), true, "a free subdomain site carries the colophon");
  assert.equal(c(APEX, true), true, "a /u/<slug> site on the platform host carries it");
  assert.equal(c("davidvalentine.org"), false, "a custom domain stays unbranded");
  assert.equal(c("davidvalentine.org", true), false, "/u/ reached on a custom domain (gated anyway) stays unbranded");
  assert.equal(c(`www.${APEX}`), false, "www is the platform, not a site");
  assert.equal(c(APEX), false, "the apex itself is the marketing site");
  assert.equal(c(`maya.${APEX}.evil.com`), false, "a lookalike host is not a free site");
  assert.equal(c(`evil${APEX}`), false, "a suffix without the dot is not a subdomain");
  assert.equal(c(`maya.${APEX}`, false, null), false, "self-hosted (no PLATFORM_DOMAIN): no thinketh brand");
});

check("the owner can switch the colophon off, and it is on until they do", () => {
  assert.equal(siteShowsCredit(undefined), true, "a site with nothing saved shows it");
  assert.equal(siteShowsCredit({}), true);
  assert.equal(siteShowsCredit({ credit: true }), true);
  assert.equal(siteShowsCredit({ credit: false }), false);
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
  for (const layout of ["app/(public)/layout.tsx", "app/u/[slug]/layout.tsx"]) {
    assert.ok(read(layout).includes("readShowsCredit("), `${layout} asks for the owner's switch`);
  }
  // A section missing from the save list flips back after the next fetch.
  assert.ok(read("state/settings-store.ts").includes("siteAppearance: current.siteAppearance"), "the whole-snapshot save keeps the switch");
});

console.log(`\n${checks} checks passed.`);
