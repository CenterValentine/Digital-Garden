# Publishing journey: brief for the realignment

**Status:** context gathered 2026-12-26, nothing decided or built. **Branch:** `feat/publishing-journey` (worktree `publish-destination`).
**Follows:** PR #392 (merged, `ad94d45f`): publish by choosing "Where?", the Publishing panel as a site map, redirects for renamed articles and sections.
**Read with:** `core/PRODUCT-PRINCIPLES.md`, `THINKETH-REBRAND-PLAN.md` (R7), `SITE-PAGES-COMPOSER-PLAN.md`, `LIVE-DEMOS-PLAN.md` (P0, step 8).

The goal: an author publishes without learning how the system works, and a visitor arrives at something that feels like a site. "Verified" below means checked in production or in the code on 2026-12-26.

## The finding that comes first: site addresses don't resolve

- `learn.thinketh.is` has no DNS record. Neither does any other `<slug>.thinketh.is` (verified with `dig`, two other names tried).
- The same site **does** open at `thinketh.is/u/learn`, and `/u/learn/field-guide` works.
- The app shows the dead address everywhere: Settings → Sites, the publish dialog, View and Copy, and the site map from PR #392. `siteOrigin()` in `lib/domain/tenancy/site-address.ts` falls back to the subdomain without knowing whether it exists.
- Only `davidvalentine.org` and its `www` are verified custom hosts.

| Option | What it takes | Trade-off |
|---|---|---|
| A. Add `learn.thinketh.is` alone | Owner: one DNS record + one Vercel domain. No code | Every new site needs the same by hand |
| B. Use `thinketh.is/u/<slug>` until a site has a working host | Code in `siteOrigin` and its callers | Works now for everyone; less attractive address |
| C. Move `thinketh.is` nameservers to Vercel | Owner. Gives a wildcard certificate | Loses Cloudflare Email Routing |
| D. Wildcard DNS record in Cloudflare, and add each site to Vercel when it is created (`addDomain` exists in `lib/infrastructure/vercel/domains.ts`) | Owner: one record. Some code | Keeps email. **Unproven:** test per-host certificates and domain limits first |

Suggested: B so the app is never wrong, A for `learn` now, then test D.

## The author's journey

| Stage | Today | Gap |
|---|---|---|
| Decide | The globe in a note's toolbar shows published or not | It isn't clickable (`PublishStatusPill` is a plain div) |
| Prepare | Title, address and type in the publish dialog | No summary, cover image or tags anywhere in the UI. All 22 live articles on the personal site have none of the three. `PATCH` accepts tags; nothing writes summary or cover |
| Preview | None | You see the public page only after it is live. The `PreviewToken` table exists, unused |
| Publish | One step, then checked (PR #392) | The check fails on any site whose address doesn't resolve |
| Schedule | "Schedule" sets a date | **It never publishes.** Vercel cron sends GET, the route only has POST (GET answers 405). Nothing is scheduled today |
| Edit later | "Live, with unpublished edits" + Update | **Never appears.** It compares `workingRevision`, which only `/items/[id]/sync` creates, and nothing calls that route (0 working revisions in production). An edited live note says "Live" |
| Restore | Every publish stores a revision; an API lists them | No UI |
| Arrange | Rename and describe sections | No ordering of sections or articles |
| Configure a site | Settings → Sites & Domains, Settings → Site Pages, the Publishing panel, the note's Publish tab | Four places. Site Pages renders only on the personal site |

## The visitor's journey

| Stage | Today | Gap |
|---|---|---|
| Arrive from search or a shared link | Article title and sitemap exist | Descriptions and share images are empty (no summary or cover). No canonical link, though a site can answer at several addresses. `/u/` pages are all titled "thinketh" |
| Site home | `DefaultTenantIndex` and `/u/[slug]/page.tsx`: near-duplicate pages | Always dark, ignoring the visitor's theme. Fixed tagline. Lists empty sections. Recent links use `/section/article`, so nested articles break |
| Section page | `PublicPathListing` | **Doesn't list nested sections**, so nothing leads to them. "← Back to the garden" on every site. Labels like "blog post" |
| Article | `BlogPostRenderer`: breadcrumb, date, reading time | Breadcrumb and Markdown link use only the last section's slug, so both break when nested. No next or related article, no author, no way onward at the end |
| Old or wrong address | Redirects (PR #392) | The 404 page is the platform's, not the site's. The personal site sends unknown addresses home without a word |
| Follow | Newsletter block | No feed |

The personal site has its own hand-built pages and header (`PersonalPublishedShell`), so other sites get the plain version of everything.

## What connects the two ends

1. **One idea of an address.** Both ends need the same correct answer. Articles build links from `path.slug` in several files; `loadSiteAddresses` / `loadSectionPath` already do it properly.
2. **What the author can't enter, the visitor can't see.** Summary, cover and tags are empty on both ends for one reason: no field.
3. **The app must not claim what it doesn't do.** Schedule and "unpublished edits" are the two remaining cases.

## Suggested phases

0. **Make it true:** addresses that open (B, plus A); show unpublished edits; make Schedule work or remove it; fix nested links and list nested sections.
1. **Author, before publishing:** summary, cover and tags with a preview of the page and its share card; the toolbar globe opens Publish.
2. **Visitor:** one shared site frame (header, home, section, article end, 404) that every site gets, following the visitor's theme; canonical links; feed.
3. **One home for a site:** name, tagline, address and look, reached from the Publishing panel. Settles what becomes of Settings → Sites and Site Pages.
4. **Later:** a note as front page, folders as sections, AI publishing, restore.

Phase 0 looks migration-free. Tagline or ordering UI may need a check of the schema first (`PublicPath.displayOrder` exists).

## A note as a section's front page: not now

**For:** you write it in the editor you know; it gives landing pages to every site, not just the personal one, and could replace Site Pages; the publishing blocks were made for such pages.
**Against:** needs a migration (`homeItemId` is described in CLAUDE.md and does not exist); a second way to decide what a section shows; a hand-written page goes stale while the automatic list doesn't; better lists and section descriptions remove most of the need.
**View:** wait until phase 2 exists, then ask whether a section page still falls short.

## Decisions for the consultation

1. Which address option (A–D)?
2. Who is this for first: the owner alone, or people who will sign up?
3. Should an edit to a live note go live by itself, or wait for Update? (Today it waits, unannounced.)
4. Schedule: turn it on (daily at 09:00 UTC, so only the date is honored) or remove it?
5. Should every site share one look, or may each choose?
6. Does the personal site keep its hand-built pages, or move to the shared frame later?

## Production snapshot (read-only)

No stranded articles, so the bug PR #392 fixed left nothing to repair. No redirects yet. Personal site: 6 sections, 26 articles (22 live). `learn`: one section at `/field-guide`, named "The Learning Garden", empty; plus a leftover Site Page "The Thinketh Field Guide" that can't render there. Two small sections on other accounts.

## Traps

- Other cron routes have the same GET problem. Do not add GET to all of them: it would switch on the trash purge, which needs the owner's go-ahead.
- `PublicPathRedirect.fromPath` is unique across all sites.
- `/u/` answers only on the platform host (`assertPlatformHost`).
- A change to public page colors needs the CI-written census baseline; IDE chrome colors are being migrated in `feat/themes-ide-chrome`.
