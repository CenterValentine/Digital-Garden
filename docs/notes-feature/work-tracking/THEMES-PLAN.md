---
title: Themes — Classic kept, Thinketh palettes added, with zero contrast fix tickets
status: in progress — Step 0 (color census) on feat/theme-color-census
created: 2026-12-17
worktree: .claude/worktrees/themes
related: THINKETH-REBRAND-PLAN.md (marketing site), the never-merged tone-scale dark re-base
sample: https://claude.ai/artifact/MxFhNq5nnvS4cu8Jgc5j8a (surface + ink roles, measured live)
---

# Themes plan

## Goal

Users choose a **palette** (Classic, Thinketh, and later Thinketh variants), and each palette has a light and a dark mode. Thinketh becomes the default. Classic stays as an option.

**The bar is zero contrast fix tickets.** We assume the current system prevents none of the failures it has had before. So every step below is checked by a machine, and nothing depends on someone eyeballing a screen.

## Why this needs structure first (the history)

These are the failure classes that produced the past contrast fixes:

| # | Failure class | Example | Why it happened |
|---|---|---|---|
| A | Light text on a light surface, or dark text on a dark surface | Folder titles and Kanban headers black on slate (2026-09-16) | Each element picked its own color per mode (`text-gray-900` + forgot `dark:`) |
| B | A dark companion added for every light color | 866 historical fix edits that added a `dark:` class | Two colors per element, picked by hand, so there is no way to add a third palette |
| C | Dim text that "looks fine" (3–4.5:1) | `--muted-foreground #7A9A9A` on slate, 2.22:1 | No measurement of token *pairs*; 99 of today's 151 failures are dim, not invisible |
| D | One token used both as a fill and as text | Accent green as button fill and as link text | Fill and text need opposite lightness |
| E | Translucent layers over unknown backgrounds | `bg-white/5`, glass panels, overlays | The final color depends on what's behind, so nobody can check it statically |
| F | Gates that scan only part of the repo | `contrast:check` covers two folders; the themes audit covers one CSS prefix | Bugs lived outside the scanned area |
| G | Fixes stranded on unmerged branches | The tone-scale re-base was believed shipped for five months | Nothing checked the values on `main` itself |

## The structure (three rules)

1. **Text gets its color from the surface it sits on, never from a per-mode pair.** A surface class (`surface-base`, `surface-raised`, `surface-sunken`, `surface-chrome`, `surface-overlay`, `surface-selected`, `surface-accent`, `surface-warning`, …) sets its background and re-points the role variables. Text uses roles: `text-ink`, `text-ink-muted`, `text-ink-accent`, `text-ink-heading`. Borders use `border-hairline` (decorative) or `border-edge` (a control's edge, ≥ 3:1). Fixes A, B and D.
2. **A palette is data.** Each palette is a typed file of values per surface and mode. A generator turns it into CSS. Before any CSS is written, every surface × role pair in every palette and mode is measured, and the build fails if one is below the floor. Fixes C and G: a bad value can't be written, on any branch.
3. **Anything that can't be measured is not allowed in migrated code.** Translucent fills over unknown backgrounds, `dark:` color utilities and raw grays/whites are banned there. Fixes E and B.

Role utilities sit in a later CSS layer than component rules, so a role always wins. (While building the sample, a component's own `border: 1px solid` reset `border-color` and silently beat `border-hairline`.)

## Contrast standard

- **Hard gate: WCAG 2.2 AA.** 4.5:1 for all text, with **no large-text exemption**. 3:1 for control edges and meaningful icons.
- **Hard gate: an APCA floor.** Lc 45 for content text and Lc 30 for fine print (placeholder, disabled, legal), via `apca-w3`. WCAG overrates dim text on near-black, which is Thinketh's ground, and APCA catches that.
- **Advisory, not a gate:** an APCA "reading comfort" score (Lc 75 for long-form editor prose). It's reported so design can see it, but it never blocks. **Style comes first.** We don't sacrifice a signature look to hit an advisory number.
- Disabled controls are recorded but exempt, as WCAG allows.

## Regression process: the color census

The census is a permanent check, run on **every PR that touches styling and nightly on `main`**.

**In plain terms:** it records the exact text color, and the color behind it, of every piece of text on every screen we cover, in light and dark, with menus and dialogs open. That record is committed. Every PR records again and compares.

| PR type | Label | What the census allows |
|---|---|---|
| **Infrastructure** (move code, add tokens, no visual intent) | `census:identical` | **No change at all.** Any difference fails. |
| **Migration** (a region onto roles) | default | Changes are allowed, but every changed or new pair must pass the floor. The diff table is posted for review. |
| **Value correction** (change a color on purpose) | `census:raise` | Only pairs using that value may change, and only toward higher contrast. |

These never mix in one PR, so an infrastructure PR can be proven by an empty diff.

**Ratchets:**
- Known failures on `main` today become a named list in the baseline. They may stay, but they can't get worse, and new ones fail.
- The axe violation count per screen only goes down.
- A coverage gate makes every page route either covered by the census or listed as not yet covered, with a reason. That list only shrinks.

**Auditing another look (`--expect=audit`).** Everything above measures Classic, the only look the app starts in. A palette passing `palettes:check` proves its token pairs, not the screens: any screen that hard-codes a color chosen for Classic's ground can fail under another look. The audit runs the same states under a chosen palette (`CENSUS_PALETTE=<id>`, or `pnpm census --palette=<id>`, or Actions → Color census → Run workflow with a palette) and judges that run **on its own**, with no baseline: a failing pair is **must fix** when it passes in Classic or reads worse than in Classic, and a **review item** when Classic fails it too and it is no worse. Each state also checks that the look really loaded (`html[data-palette]`), so a page that quietly stayed on Classic can't read as clean. An audit never becomes a baseline: `--update` under a palette is refused, and so is judging a palette run in any other mode. Run it on the look you intend to make the default; the accents change only the gold ramp, which `palettes:check` already covers, so Brass stands in for them.

**Why computed colors and not screenshots:** computed styles are the same on macOS and Linux, so there's no anti-aliasing tolerance and no "regenerate on CI" step. Exact equality is a fair test.

## The `dark:` ban (in migrated regions only)

The ban covers `dark:` combined with color utilities (`text-`, `bg-`, `border-`, `ring-`, `fill-`, `stroke-`, `from-`/`via-`/`to-`, `placeholder-`, `divide-`, `outline-`, `decoration-`, `shadow-`), plus raw grays and whites (`text-gray-*`, `text-white`, `bg-white/N`, …). `dark:` stays allowed for non-color uses (`dark:hidden`, layout tweaks). What replaces it is CSS variables: `text-ink-muted` is `color: var(--ink-muted)`, and the palette fills in that variable per mode.

The ban starts in each region when that region's migration PR lands: a list of migrated paths that lint enforces. Main has 3,602 `dark:` color uses in 276 files. They're migrated region by region, not all at once.

## Steps

### Step 0: Census and baselines (this PR; changes nothing visible)

- [x] Plan doc (this file)
- [x] `@axe-core/playwright` and `apca-w3` as devDependencies (`culori` arrives with the palette generator in Step 1)
- [x] `scripts/census-fixture.ts`: one fixture user per signed-in state per mode (the IDE stores tabs and layout server-side, so a shared user leaked state between parallel tests), all recreated on every run. It refuses any non-local database.
- [x] `tests/e2e/census/`: in-page collector, state registry (routes × states), spec
- [x] `scripts/census-diff.ts`: compares against the baseline, enforces the three PR types and the ratchets, and writes a markdown report
- [x] `scripts/validate-census-coverage.ts`: every page route is covered or listed with a reason (in `build`)
- [x] Baselines committed. **CI owns them**: a baseline made on a Mac never reproduces on Linux (fonts, rasterization, timing). To regenerate, add the `census:rebaseline` label; CI writes the baseline, re-checks it against itself, and uploads the `census-baseline` artifact to commit. Remove the label before pushing it.
- [x] Pixel sampling for glass, image and overlay backgrounds; off-screen text scrolled into view (measured coverage 22% → 99%)
- [~] Determinism: CI wrote the baseline and its same-job re-check found zero differences (run 50509319000). Still owed: two normal PR runs from the committed baseline, each showing zero differences.
- [x] Known coverage gaps (the census cannot see these yet):
  - the AI-context banner in the folder view (a dev-build double fetch makes it blink, so the census marks it already shown)
  - live collaboration states (collab doesn't connect in CI, so notes are measured on the local-fallback path)
  - `ide-focus`'s right-panel skeleton never resolves (harness or app bug, undetermined)
  - 43 page routes are listed in `tests/e2e/census/uncovered.ts` with reasons
- [x] `.github/workflows/color-census.yml`: Postgres service container, migrations, census on styling PRs and nightly

### Step 1: The machinery (`census:identical`)

- Palette type + generator + a pair gate that fails the build below the floor (`culori`, `apca-w3`).
- Classic expressed as a palette that reproduces today's values exactly. This is proven by an identical census.
- Surface classes + role utilities in a late layer. Nothing uses them yet.
- `html[data-palette]` axis next to `.dark`. The pre-hydration script and settings store learn about palettes, with Classic as the default for now.

### Step 2: Classic value corrections (`census:raise`)

- One PR per token family (muted text first, since it's the top failure). Each removes named failures from the baseline.

### Step 3: Region migrations (default census rules)

- One region per PR, largest first (`components/content` has 1,277 `dark:` uses). Codemod the mechanical pairs; decide the ambiguous ones per site and show them in the diff. Turn on the lint ban for that region.
- Done: IDE chrome (3a-3d, #394). Done: settings pages (3e-1): solid sidebar headings, the mechanical pass over 46 files, hand fixes for tinted chips and fill buttons, Browser Bookmarks' inactive sections as real disabled fieldsets. Under Thinketh the settings must-fix list went from 299 to 7 (the audit after #405).
- Done: finishing the audit list (the rest of the 32 product items): one base rule lifts the browser's 50% placeholder to 70% of the field's own text color; Classic's `on-gold` is `#18222B` (5.79:1 on the darkest gold stop, was 2.99:1 on the lightest) and the pair gate now checks Classic's gold fills; the editor body (links `#1D4ED8` on light pages, tip, warning and danger callout titles one step darker, code blocks a dark panel on light pages with comment, params and tag colors lightened inside the editor only because the AI chat shares the unscoped `.hljs-*` rules on light grounds, "Done task" at 0.7 opacity); the folder "Add notes" line, the mobile landing's muted lines, two site-pages lines and the avatar (a solid gold disc with the `on-gold` letter; gold on a 20% tint of itself could never read).
- Next regions: the remaining settings groups the tool can't decide (about 140, existing debt that fails the same way in Classic); the app shell and top bar; AI chat; the site-pages composer as a whole (it is dark-designed, so its text and backgrounds change together).

### Step 4: Thinketh palettes

- Done: Thinketh light and dark as palette files (the site's near-black and cream; light is derived paper and ink) in five accents: **Brass (the default Thinketh)**, Sage, Mist, Silver and Ember (the site's coral, close to the danger red, so not the default). Each passes the pair gate outright, including the brand ramps read as text on the page and on tinted panels, and `on-gold` as the label on a gold-ramp fill. Accents write only their difference from the Ember base in the generated CSS, and `palettes:check` resolves that back to full values.
- Done: Settings → Appearance → Look: a family choice (Classic, Thinketh) and, for Thinketh, an accent choice. Opt-in; the default stays Classic.
- Done: the census palette axis (see Regression process → Auditing another look).
- Done: a **block gallery** census state (`ide-note:blocks`). The fixture's "Second note" holds one of each custom block that renders the same every time (section header, card panel, columns, tabs, pull quote, divider, the input blocks, stopwatch, habit tracker, table of contents). Left out on purpose: diagrams (async), embeds that need other content, summaries that read the API, the "/" menu and the selection toolbar (fixed dark panels that do not change with the look; typing "/" would edit the note other states read). Pages with their own system or fixtures stay in `uncovered.ts` (published sites, admin, MCP consent and approval).
- Done: the first Thinketh audit (Brass, 60 screens, light and dark): 540 must-fix, 324 of them product UI. 299 were on settings pages (one color pair, the dark sidebar headings, was 165 of them); 216 were on `/design-system`. After the settings slice (#405): 247, of which settings 7 and the rest of the product 32; 215 on `/design-system`. The re-audit after the finishing PR, with `/design-system` skipped and the block gallery added: **0 must-fix** (the gallery first showed 9: tabs, the table of contents, the pull quote and the fold chevron followed no look, and two habit-tracker buttons read the dev PR pill as their ground).
- Decided: `/design-system` is a developer showcase of Classic's own swatches (nothing links to it). Its census state carries `classicOnly`, so an audit of another look prints it as "not judged" with the reason and Classic's baseline still guards it. Never use that flag to hide a screen a user lives in.
- Learned: the census ground screenshot hides `[data-dev-chrome]` (the dev banner and PR pill). The entries and axe already skipped it; the screenshot did not, so a fixed pill over a text box read as that text's ground. Anything dev-only and fixed-position must carry `data-dev-chrome`.
- Done: new accounts start on Thinketh (Brass). Stamped at the two creation points with `newAccountSettings()`; `DEFAULT_PALETTE_ID` stays `classic` so no existing account moves; a 10-minute first-paint cookie keeps a new browser from painting Classic first; `pnpm new-account-look:check` pins the stamp, the default, every creation site and the script's cache-beats-hint rule.
- Was next (the audit read clean, 0 must-fix; what remains is debt that fails identically in Classic): make Thinketh the default for new accounts (stamped at account creation, see BACKLOG). Existing users get a one-time "try the new look" prompt.

### Later

- User-edited variables (Tier C), checked in the browser at save time with the same pair gate.
- Published site and the browser extension's own stylesheet, generated from the same palettes.

## Open decisions

- Whether existing users are flipped to Thinketh or prompted (current plan: prompt).
- (Decided) Thinketh ships as Brass (default), Sage, Mist, Silver and Ember. More accents are one entry in `thinketh-accents.ts`.
