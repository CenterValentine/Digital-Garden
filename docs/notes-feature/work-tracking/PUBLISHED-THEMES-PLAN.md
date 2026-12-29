# Published themes: plan

**Status:** plan reviewed by the owner on 2026-12-28. The fixes in section 7 are built on `feat/published-themes`; the themes are not.
**Order:** the fixes in section 7 come first, then the phases in section 8.

A published theme changes how a site's pages look. The owner, or an AI acting for them over MCP, can write one, see it, and publish it.

## 1. Decisions so far (owner, 2026-12-28)

| Topic | Decision |
|---|---|
| Themes can change | Page background (color, art, image), page layout, article title, introduction, date and tags, way back, body text, headings, links, bold, divider, lists, quotes, tables, code, image corners, article cards, callouts |
| Always the same | The thinketh credit (it has its own switch) and the light/dark button |
| Designed blocks | Not themed. They keep the fonts and colors they use today |
| Fonts | Any available font is allowed. Easy-to-read body fonts are recommended, not forced |
| Problems found | Warn, don't block (security is handled separately, section 4) |
| Extra CSS and HTML backgrounds | Open to everyone. Safety comes from cleaning them before they reach a page, not from limiting who may write them |
| AI | May save themes, look at screenshots, and finish publishing on its own |
| Introduction | A note gets a description, which becomes the visible introduction |
| Interactive HTML | Later, as its own window. Ticket: [#402](https://github.com/CenterValentine/Digital-Garden/issues/402) |

Body text, lists, page layout and the way back were on in the survey but not named in the owner's list, so they are assumed in. The light/dark button was suggested as fixed and is assumed to stay so.

## 2. What a theme is

One record with two complete halves, light and dark:

- **Roles, not elements.** The same roles Classic and Thinketh define in `lib/design/palettes/types.ts`: background, text, muted text, accent, heading, divider, edge, plus raised and sunken surfaces.
- **Fonts** for reading, headings and small text.
- **Shape:** column width, text size, line height, corner radius, title size and style.
- **Background layers**, back to front: base color, gradient, pattern or drawing (SVG), image, designed HTML.
- **Ornaments:** divider style, quote mark, list marker.
- **Extra CSS** for whatever the fields don't cover.

Starting themes: **Today** (unchanged, and the default), **Classic**, **Thinketh** and **Growth Rings**. No existing site changes until its owner applies a theme.

## 3. Boundaries that prevent conflicts

One file, the **theme contract**, lists every part, its limits and the reason. The Design dialog, the MCP instructions, the checks and the documentation all read from it, so they can't disagree.

Every part has one of three levels:

- **Fixed:** no theme can reach it.
- **Guided:** free to change, with a recommended range. Outside it, a warning.
- **Open:** anything goes.

| # | Boundary | Why |
|---|---|---|
| 1 | **Light stays light, dark stays dark.** The light half needs a light background and the dark half a dark one | The most important rule. Designed blocks choose their colors by mode, so a dark background in light mode would make them unreadable |
| 2 | **Both halves are always complete.** Missing values come from Today | Half a theme is how white text ends up on a white page |
| 3 | **Background art stays behind the text and stays quiet there** | Contrast is measured against the busiest area behind the column, not the average |
| 4 | **Color is never the only signal.** Links keep an underline; warning and danger callouts stay distinct | Callouts carry meaning |
| 5 | **Ranges for reading** (guided): body 16 to 21px, line height 1.5 to 1.8, column 560 to 760px, title 28 to 56px | Keeps text comfortable on phones and desktops |
| 6 | **Reading fonts and display fonts are separate lists** (guided) | A decorative font suits a title, not a page of text |
| 7 | **An author's own formatting wins.** Text the author colored in the note keeps that color | The theme is the setting, not the content |
| 8 | **Movement is optional.** Everything works with reduced motion on, and nothing loops behind text | Accessibility and battery |
| 9 | **Theme CSS can't reach** designed blocks, the credit, the light/dark button or keyboard focus outlines | Keeps the page usable whatever a theme does |

Two considerations that aren't rules:

- Designed blocks keep today's sans font. Growth Rings uses a serif for body text, so the two will sit side by side. Phase 1 must show that pairing on real blocks before Growth Rings ships.
- Fonts come from the ones the app already hosts. Loading others from Google would tell Google about each visitor. New fonts can be added to the hosted list.

## 4. Warnings, and the few things that are removed

**Design problems warn and never block:** low contrast, text outside the recommended ranges, a busy background, a missing phone version. Each names the part, the measured value and a suggested fix. Contrast uses `lib/design/palettes/contrast.ts`.

**Security problems are removed, with a note saying what and why.** The theme still saves. A warning isn't enough here, because the person at risk is the visitor, who never sees it.

| Removed | Because |
|---|---|
| Anything that loads from another site | It would let that site track visitors |
| Anything that covers or replaces the page outside the content area | It could imitate a sign-in form |
| Scripts, in any form | `thinketh.is/u/<name>` shares an address with the app, so a script there could act as a signed-in visitor |

### When it is cleaned

Everyone may write CSS and HTML backgrounds, so safety can't depend on who wrote them. The same cleaner runs at three moments:

| Moment | What happens | Why then |
|---|---|---|
| **Saving** a draft | Cleaned, and anything removed is listed with the reason | The author, or an AI, can fix it while they are working |
| **Publishing** a version | Cleaned again and frozen | What was previewed is exactly what goes live |
| **Showing** the page | Cleaned by the current rules, then sent | A rule added later also protects themes published before it |

The last one is the guarantee. The first two are there to be helpful. The result can be cached by the theme's content and the rules' version, so visitors don't wait for it.

### How it is cleaned

- **CSS** is parsed on the server with a real CSS parser, limited to the content area and rebuilt from what is allowed. Text matching isn't good enough. `lightningcss` already comes with Tailwind; check it first.
- **HTML backgrounds** are cleaned like published articles (`lib/domain/content/published-html-sanitizer.ts`), then shown in a sealed frame: no scripts, no clicks, no access to the page.
- **Images** are uploaded to the site's own storage.
- **The page's policy** (fix 3) is the backstop if something still gets through.

## 5. Page sizes: what an AI needs to know

An AI does not know the page's proportions unless it is told. The theme tool returns this with every theme, read from the contract:

| Screen | Size | Text column today | Space beside the column |
|---|---|---|---|
| Desktop | 1280 × 800 | 624px of text | about 328px each side |
| Tablet | 820 × 1180 | 624px of text | about 98px each side |
| Phone | 390 × 844 | 342px of text | 24px each side |

These are the screenshot sizes Live Demos already uses. Real screens vary, so it also needs these rules:

- **Page height is unknown.** An article may be one screen or forty, so a background never stretches to the page. It is attached one of three ways: **fixed to the window**, **at the top of the page**, or **repeating**.
- **Each image has a focal point** that stays visible when it is cropped.
- **Phones may get their own image.** A wide image on a phone shows only a narrow slice.
- **Sizes to ask an image generator for:** 1792 × 1024 for wide and 1024 × 1792 for phones, which the garden's own image tool already supports.
- **Quiet zone:** the text column. Detail belongs at the sides and the top. On phones there are no sides, so art goes at the top or gets fainter.

## 6. MCP tools

New permission: **Site themes**. It is separate because it changes a public site. MCP has no publishing tools today (related: #364).

| Tool | Does |
|---|---|
| `garden_theme_read` | The site's theme, saved themes, the contract, page sizes and current warnings |
| `garden_theme_write` | Saves a draft. Returns warnings and anything removed |
| `garden_theme_preview` | Screenshots of the draft: a real article and a section page, on desktop and phone, light and dark |
| `garden_theme_publish` | Makes the draft live |

**The AI looks before it publishes.** `garden_theme_publish` only accepts a draft whose current version has been previewed. The server enforces this, so it doesn't rely on the AI following instructions. If the draft changes, it must be previewed again.

- **Every publish is saved as a version**, and the owner can undo it with one click. The owner sees that an AI made the change.
- **If screenshots aren't available,** the AI can still save a draft, and the owner applies it from the Design dialog.
- **Production screenshots need a service switched on:** the home-server browser or the Vercel Sandbox option that Live Demos uses. Check which is on before phase 4. The sandbox costs money.

## 7. Fixes first (built)

`pnpm publishing:safety:check` pins them: it puts attack values into every field of every block, and checks that ordinary content comes out unchanged.

| # | Fix | Where |
|---|---|---|
| 1 | **Published articles are cleaned as the last step before a visitor sees them.** This began as the newsletter message; button links and block backgrounds had the same gap | `lib/domain/publishing/render-html.ts`, `published-html-sanitizer.ts` |
| 2 | **Bold text, table headers and table lines are visible in light mode** | `app/globals.css` |
| 3 | **Published pages have a content security policy**, in report-only mode | `lib/domain/platform/published-policy.ts`, sent by `proxy.ts` |
| 4 | **Links above an article, on site home pages, in the sitemap and in `llms.txt` are right** for `/u/` sites and nested sections | `components/public/renderers/WayBack.tsx`, `loadSectionPaths` |
| 5 | **Cover image addresses are checked** before they go into CSS | `lib/domain/content/cover-image.ts` |
| 6 | **Block previews in the editor are cleaned too**, since a shared or imported note can carry the same thing | `lib/domain/blocks/preview-html.ts` |
| 7 | **Galleries, counters, diagrams and newsletter forms work on `/u/` sites**, which never loaded the page script | `components/public/PublicPageScript.tsx` |

**Before the policy is enforced:** read a week or so of `csp:violation` log lines, and check a page with a Mermaid diagram, which wasn't covered by the browser test.

## 8. Phases

**Phase 1: themeable pages.** Move the parts in section 1 from fixed colors to theme roles, make `/u/` pages consistent (the home page is always dark, articles follow light and dark but sit under the platform's own menu bar), and add the four starting themes. "Today" must look identical apart from the fixes.

**Phase 2: introduction and tags.**
- **Description:** one plain-text field on the note, editable in the note and in the Publish dialog. It appears as the introduction, on article cards and when a link is shared. Publishing keeps a copy, so later edits stay private until you update the article.
- It also helps AI: search results can show the description instead of reading the whole note, which costs less.
- **Tags:** published tags exist in the database, but nothing in the app sets them. None of the 84 published items has any, while 2 of the 83 live notes have ordinary tags. The Publish dialog will show the note's own tags and let the owner choose which are public. Tags are never made public automatically.

**Phase 3: Design dialog.** Opens from a site's ⋯ menu, preview left and controls right. Pick, adjust, see warnings, apply, undo. Includes background layers and images.

**Phase 4: AI.** The MCP tools in section 6, and the same tools in the garden's own chat.

**Phase 5: extra CSS and designed HTML backgrounds, for everyone.** Last, because they carry the most risk. The policy in fix 3 must be enforcing by then, and the cleaner gets the same attack check as articles.

## 9. Database changes

Two migrations, both run by the owner:

- **Phase 2:** a description on `ContentNode`, so any kind of item can have one.
- **Phase 3:** saved themes and their versions, following Live Demos' saved releases, and the active version on each site.

Phase 1 needs none: the chosen starting theme fits in the per-site appearance setting that holds the credit switch.

## 10. Reused, not rebuilt

| From | Used for |
|---|---|
| `lib/design/palettes/` | Theme format, contrast checks |
| Live Demos `lib/preflight.ts` | The shape of warnings |
| Live Demos `server/render.ts` | Screenshots |
| Live Demos releases | Versions and undo |
| `lib/domain/mcp/tools/demos.ts` | Tool structure, refusing to overwrite a newer edit |
| `lib/domain/ai/image/` | Generated backgrounds |
| Live Demos' separate domain | Interactive HTML, later |

## 11. Out of scope

- The personal site's hand-built pages. Its published articles and sections can be themed.
- Different themes per section.
- Interactive HTML (see the ticket).
- Theming designed blocks.

## 12. Open questions

1. **Should the introduction appear on articles already published?** Recommended: only after the owner adds a description and updates the article.
2. **Is Growth Rings heading the right way?** It is in the survey page as a first sketch.
