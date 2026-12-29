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

## Heuristic walkthrough (2026-12-27)

One reviewer walked the running app (local, light theme, 1400px, new member account) with one task: "put this note at learn / field-guide". Not a test with real users. Severity is NN/g's 0 to 4.

**Root cause:** the screens are organized by the system's parts (site, host, section, page, item). The user has one thought: "put this there". They must assemble the parts, in the right order, across six places: Settings > Sites & Domains, Settings > Site Pages, Settings > Extensions > Publishing, the left Publishing panel, the note's Publish tab, the toolbar globe.

| # | Seen | Heuristic | Sev. |
|---|---|---|---|
| 1 | A new site is called reachable "automatically", "free, no setup required"; in production it has no DNS | Visibility of status | 4 |
| 2 | An edited live note still says "Live", with a green globe | Visibility of status | 4 |
| 3 | "Site created" is a dead end: no link to the site, its sections, or publishing. The two halves of the task never meet | Match with the real world | 3 |
| 4 | On a note, no visible word "Publish". The right sidebar starts closed; its tab is an unlabeled globe | Recognition over recall | 3 |
| 5 | Four globes: left rail (site map), toolbar (status, not clickable), right tab (publish), settings (sites) | Consistency | 3 |
| 6 | Site Pages shows a description and one dropdown, then nothing: no empty state, no way to start | Help users recover; visibility | 3 |
| 7 | "Section" means a group of articles in Publishing and a block of a page in Site Pages. Also: slug, host, hostname, custom domain, primary, personal, destination, directory, publishing workspace | Consistency; real-world match | 3 |
| 8 | The slug is described as "optional, auto-derived" and "used in URLs". No preview, availability check, or word that it is the web address; the UI can't change it later | Error prevention | 3 |
| 9 | Create form sits above the list of existing sites, though creating is rare | Minimalist design | 2 |
| 10 | Publish row: Re-publish, Unpublish and View are small gray text of equal weight; the menu covers the row it belongs to; the address is cut off | Minimalist design; control | 2 |
| 11 | "Archive", "Unpublish" and "Delete permanently" sit together with no explanation of the difference | Error prevention | 2 |
| 12 | Settings > Extensions > Publishing only points to another settings page | Minimalist design | 1 |
| 13 | Visitor: home is always dark, section and article are light. Reads as two sites | Consistency | 3 |
| 14 | Visitor: home and section content touches the top edge; no site name or menu on section and article pages | Consistency; status (where am I) | 3 |
| 15 | Visitor: "Blog post" label on a guide article; "Back to the garden"; bare "1" for a count | Real-world match | 2 |

**What already works:** the publish dialog (one question, address shown first), the "It's live" result with a real check, and the site map's grouping by address.

**Design rules that follow:** one door (a labeled Publish button on the note), one home per site (the Publishing panel, replacing the settings pages), four words (site, section, article, address), and every step ends by offering the next.

> **Building? Read [PUBLISHING-BUILD-PLAN.md](PUBLISHING-BUILD-PLAN.md) first.**

## Decided 2026-12-27

- **One home (owner):** site settings may leave the settings pages and move into the Publishing panel.
- **Clickable mock of the whole path:** https://claude.ai/artifact/VBC95zYiYALynkb3KqQLbv (awaiting the owner's reaction; the rest of the design is not approved yet).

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

## Owner input on the mock, 2026-12-27

**Decided**
- Wherever an address is chosen, show the ones that already exist (sites and paths).
- Owner and admins: `name.thinketh.is`, with no second part required. Everyone else: `name.<code>.thinketh.is`, where `<code>` is one letter or digit by default, or a word of up to 7 characters. The PAIR (name, code) is unique, and both parts sit in the one address field.
- Mirroring folders in `/paths/` adds a recall burden the owner doesn't want.

**Facts**
- Paths are NOT linked to folders. `PublicPath` is its own tree (`parentId`, `slug`, `tenantId`) with no `ContentNode` relation. "Folder as section" was only ever a later idea in this brief.
- Hostnames ignore case, so codes can't be case-sensitive: 36 single characters, not 62.
- `Tenant.slug` is globally unique and `extractSubdomainSlug` accepts one label only. The pair needs a migration plus resolver changes.
- `*.thinketh.is` certificates cover ONE label. `learn.a.thinketh.is` needs its own certificate or a `*.a.thinketh.is` wildcard. Let's Encrypt allows 50 new certificates per registered domain per 7 days with no override. Vercel wildcards with outside DNS need `_acme-challenge` delegated for each wildcard. `learn-a.thinketh.is` would fit under one wildcard.
- Reserve words so a member's code can't equal an owner site name (`x.garden.thinketh.is` would look like the owner's).

**Assumed in the mock, not decided**
- A word belongs to the first person who uses it; single characters are shared by everyone.
- A member's next site reuses their existing code when that pair is free.
- Sections can nest and a section page lists the sections inside it. The article ending is editable.

### Path picker, second mock review (2026-12-27)

**Decided by the owner:** spaces become hyphens; `/writing` and `writing/essays` are both accepted; picking a place writes the path; typing the path moves the selection; no linear radio list for nested places.

**Mock's answer, awaiting reaction:** one tree plus one path field, both read from a single value (`plan()` in the mock). The new section or article is drawn in the tree where it will land. A typed path that already exists means "inside it", not an error. Missing sections in a typed path are created and named in a note. A pasted link loses its domain. The same control is used to publish, add a section, and move or rename one.

**NN/g:** no published guideline found for nested pickers. Forgiving input and tidying while typing are supported (articles: slips, date-input, 4-principles-reduce-cognitive-load). The tree is our own judgement.

### Third mock review (2026-12-27)

**Decided by the owner**
- The path map is the winning design. It stands on its own as a preview, never boxed as a form field.
- An unknown middle part of a path offers to change the section that owns it.
- Pages carry more than a name and description: free attributes, edited as a form or as JSON, compact and in their own space beside the settings panel.
- A section and a published article can't share an address. Drafts are checked against what is live when they publish.
- "NN/g approved" means borrowing its judgement, not a literal approval.

**Mock's answers, awaiting reaction**
- Selecting a site, section or article turns the main area into its map plus Details; name, description and path stay in the right sidebar (no second side panel).
- Author and tags show on the page and the cover on shared links; other attributes stay hidden from visitors.
- Drafts don't reserve a name. A clash offers the next free name. Same name in different sections is fine.

**Gap in the shipped app:** `addressConflict` compares articles with articles and `sectionAt` compares sections with sections. Nothing compares the two, and `resolvePublicPage` serves a nested published article before a section, so an article can hide a section's page. `addressConflict` also counts drafts and deleted articles, which differs from the rule above, and `@@unique([pathId, slug])` enforces it: letting drafts share a name needs a migration.
**Schema:** neither `PublicPath` nor `Tenant` has a JSON column for attributes; articles have `PublicItemRevision.metadataSnapshot`. Needs a migration.
