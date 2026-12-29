# Publishing realignment: build plan

**Start here after a compaction.** The why, evidence and traps are in [PUBLISHING-JOURNEY-BRIEF.md](PUBLISHING-JOURNEY-BRIEF.md). This file is what to build and in what order. Written 2026-12-27. Steps 1 and 2 are built; next is step 3.

- **Branch / worktree:** `feat/publishing-journey` in `.claude/worktrees/publish-destination`, merged with `origin/main` 2026-12-27, pushed with steps 1 and 2. PR #392 (the first round) is merged.
- **Mock = the visual and behaviour spec:** https://claude.ai/artifact/VBC95zYiYALynkb3KqQLbv (slug `e42c2f61-ef80-43c7-9018-847581bda9ed`). Read `project/Main.dc.html` with `read_file`: its logic class holds `tidyPath`, `walk`, `plan`, `typePath`, `near`, `holder`, `free`, `rows`. Port the behaviour, not the colors: the mock uses the Thinketh Garden palette, the app uses palette roles.

## Decided by the owner

1. **One home:** everything about a site lives in the Publishing panel; site settings may leave the settings pages.
2. **Location map:** a tree of the site with the new or moving item drawn where it will land. It stands alone as a preview, never boxed as a form field. Its label is **Location** (a site's own overview: **Site map**).
3. **Path field and map are one control.** Clicking writes the path, typing moves the selection. Accept `/writing`, `writing/essays`, spaces (become hyphens) and pasted links. No radio lists for nested places.
4. **An existing path means "inside it"**, not an error. Missing sections in a typed path are created, and the UI says so.
5. **A changed middle part offers to change the section that owns it.** Only when one part changed or the names are close. State how many articles move; allow undo.
6. **Details:** free attributes as a compact form or JSON, one object behind both, in their own space beside the settings panel.
7. **No two things share an address:** sections and published articles are checked against each other, and a draft is checked when it publishes. Offer the next free name.
8. **Show existing sites and paths** wherever an address is chosen.
9. **Member addresses:** owner and admins get `name.thinketh.is`; others pair the name with one letter or digit, or a word of up to 7 characters, inside the same address field.
10. Mirroring folders in paths is not wanted.

## Not decided (ask; don't assume)

| Question | Recommendation | Blocks |
|---|---|---|
| Members: dot (`learn.k`) or hyphen (`learn-k`)? | Hyphen: one certificate covers all | Step 7 |
| Does a custom word belong to one person? | Yes | Step 7 |
| How many sites per member? | A limit; number is the owner's | Step 7 |
| Do visitors see custom details? | Only author, tags, cover | Step 6 |
| Do drafts hold their address? | No, but the live app does today (`@@unique([pathId, slug])`); keep that until answered | Part of 1 |
| Addresses until a site's own host works | Show `thinketh.is/u/<slug>` | Step 4 |
| Does an edited live note wait for **Update**? | Yes | Step 5 |
| Schedule: fix or remove? | Fix, day only | Step 5 |
| Where Site Pages goes | Personal site only | Step 3 |

## Steps

1. ✅ **Address clash fix (bug, no migration).** Built. One clash predates it on production: `/blog/permaculture` is a live article and an empty section; the owner decides which keeps the address. What it was: check articles and sections against each other on create, move, rename and publish. Today `addressConflict` compares articles only and `sectionAt` sections only, and `resolvePublicPage` serves a nested article first, so it hides the section. 
2. ✅ **Location control (no migration).** Built: `lib/location.ts` (rules), `components/location/` (map and path field) in `extensions/publishing/`. What it was: a pure module for the path rules, covered by a gate next to `scripts/validate-publish-destination.ts`. Then the map component, used in `PublishDialog`, `CreatePublicPathDialog` and section settings. Server work: create several nested sections in one transaction, and move a section to another parent (today's PATCH checks only the current parent), with a loop check and redirects.
3. **One home.** + New site, site settings, own domain and Search & AI move from `components/settings/sites/*` into the Publishing panel. Old settings routes redirect. Selecting a site, section or article opens its map and Details in the main area, with name, path and description in the right sidebar. **Check first** how an extension can own the main area without a content node.
4. **Honest addresses.** Show an address that works, with a real reachability check, and remove "no setup required".
5. **Trustworthy status.** Edited live notes say so and offer Update. Fix or remove Schedule. Trap: don't add GET to every cron route; that switches on trash purge.
6. **Details (migration).** JSON attributes for `Tenant` and `PublicPath` (neither has a JSON column). Decide whether articles reuse `PublicItemRevision.metadataSnapshot`. Article cover and summary already exist on `BlogPostPayload`, tags on `PublicItem.publicTags`: write to those, don't duplicate them.
7. **Member addresses (migration + DNS).** After the answers and a Cloudflare + Vercel certificate test. `extractSubdomainSlug` accepts one label; `Tenant.slug` is globally unique.
8. **Visitor side.** One frame for every site, nested sections listed, something to read next.

## Rules that bite here

- **Colors:** main's new "Color & Themes" section in `CLAUDE.md` applies. Use `text-ink*`, `surface-*`, `bg-wash-*`; no `dark:` colors in new UI. The color census baseline is CI-written.
- **memguard** for typecheck, lint, gates and dev servers. Blank `VERCEL_API_TOKEN` on local test servers so the domain form can't touch real domains.
- **Migrations** are owner-run; hand over a script. Supporting panels go in the right sidebar, never a second one.
- **Test off `localhost` thinking:** every subdomain resolves there, which is how dead addresses shipped in #392.

## Next layer: design theme center (its own PR, after #397)

The owner's brief, 2026-12-28. Not designed yet; start with a consultation.

- One place where a user, or AI on their behalf, styles their published pages with CSS.
- Background images, and designed HTML backgrounds, applied securely.
- The "Grown in thinketh" colophon (gold growth rings, fading rules, italic serif, quiet
  hover motion; `components/public/ThinkethColophon.tsx`) is the direction for a
  published-page theme.
- Per-site appearance already has a home: the `siteAppearance.sites[tenantId]` user
  setting (no migration), today holding only the colophon switch.
- Security is the design problem: user CSS and HTML run on pages strangers visit, and
  every thinketh subdomain shares a parent domain. Settle sanitizing, scoping, CSP and
  sandboxing before any editor UI.
