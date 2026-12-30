# Published themes: plan

**Status:** plan reviewed by the owner on 2026-12-28, revised the same day for navigation, logo, motion and light/dark. The fixes in section 9 shipped in [#403](https://github.com/CenterValentine/Digital-Garden/pull/403). Phases 1 and 2 are [#406](https://github.com/CenterValentine/Digital-Garden/pull/406). Phases 3 to 5 are built on `feat/published-design-dialog` (2026-12-30).

A published theme brings art and design into publishing. It changes how a site's pages look, how a visitor moves around them, and how they move.

**Theme author**, in this document, means exactly two things: the site's owner, signed in and editing a theme for their own site, or an AI the owner has authorized, working through MCP or the garden's own chat. Visitors can never write, change or choose a theme.

## 1. Decisions so far (owner)

| Topic | Decision |
|---|---|
| Themes can change | Page background (color, art, image), page layout, navigation at the top, logo placement, breadcrumbs, article title, introduction, date and tags, body text, headings, links, bold, divider, lists, quotes, tables, code, image corners, article cards, callouts, and directory pages (`/path`) with everything on them |
| Always the same | The thinketh credit (it has its own switch) |
| Light and dark | Pages follow the visitor's device. There is no button unless the owner turns one on for the site. A theme may place and style the button, not add it |
| Navigation | Theme authors get free space at the top of the page. No rigid form |
| Home | The author decides what home is: the site's front page, a directory page, an article or another site. It is never assumed to be thinketh.is. The `<site-home>` tag marks the link, and only its absence warns |
| Starting logo | Thinketh's, on custom domains too, until the owner replaces it or makes a theme without it |
| Motion | Transitions and CSS animations are welcome, within section 5 |
| Designed blocks | Not themed. They keep the fonts and colors they use today |
| Fonts | Any available font is allowed. Easy-to-read body fonts are recommended, not forced |
| Problems found | Warn, don't block (security is handled separately, section 6) |
| Extra CSS and designed HTML | Any theme author may write them. Safety comes from cleaning them before they reach a page |
| AI | May save themes, look at screenshots, and finish publishing on its own |
| Description | Every item can have one, for its owner or team as much as for readers. Publishing can use it as the visible introduction. The app calls it **Description**; "introduction" is only the word for how it reads on a published page |
| Interactive HTML | Later, as its own window. Ticket: [#402](https://github.com/CenterValentine/Digital-Garden/issues/402) |

Body text, lists and page layout were on in the survey but not named in the owner's list, so they are assumed in.

## 2. What a theme is

One record with two complete halves, light and dark:

- **Roles, not elements.** The same roles Classic and Thinketh define in `lib/design/palettes/types.ts`: background, text, muted text, accent, heading, divider, edge, plus raised and sunken surfaces.
- **Fonts** for reading, headings and small text.
- **Shape:** column width, text size, line height, corner radius, title size and style.
- **Background layers**, back to front: base color, gradient, pattern or drawing (SVG), image, designed HTML.
- **Navigation:** the arrangement at the top, or the author's own design (section 3).
- **Ornaments:** divider style, quote mark, list marker, breadcrumb separator.
- **Motion:** entrances, hover effects and moving art (section 5).
- **Extra CSS** for whatever the fields don't cover.

Starting themes, approved from the design study on 2026-12-29:

| Theme | What it is |
|---|---|
| **Classic** (the default) | One plain column, one sans font, thin lines, no art |
| **Thinketh** | A gilded title page: the tree in turning rings, medallions for sections, dot leaders, a reading ring |
| **Growth Rings** | One ring for each article, oldest at the center; headings in a left column |

Classic replaces the look published pages had before, so every site changes when this ships. The personal site keeps its own colors and fonts until its owner picks a theme.

### Page parts

Each kind of page is a list of parts the owner turns on, off and reorders (`lib/domain/publishing/themes/parts.ts`). A theme decides how a part looks, not whether it is there.

| Page | Parts |
|---|---|
| Front | Title and art, newest article, sections, recent with pages |
| Section | Title, sections inside (always shown, hidden when empty), articles with pages, recent from anywhere (off at first) |
| Article | More from this section. The title and body always show |

The front page's line under the name is the site's tagline, which the owner can edit or empty.

### New themes and versions are different things

| | Making a new theme | Changing a theme |
|---|---|---|
| **For** | A different design | The same design, improved |
| **How** | Copy a theme the author names, starting or saved, and give it a new name | Edit it. Publishing saves a version by itself |
| **Going back** | Switch to the other theme | Undo, or pick an earlier version |

- The author, or the AI, always says **which** theme to copy. It can be a starting theme or any theme the owner has saved, on any of their sites.
- A copy takes the design. It doesn't take the version history, or anything that belongs to the site: logo, links and Home.
- Starting themes can't be edited by any user or AI. Changing one makes a copy first. They live in code, and the owner changes them there, working with Claude.

### Built-in themes and your own (owner, 2026-12-29)

- **The themes area says loud and clear that you can make your own, and how.** It has two groups, **Built in** and **Your themes**. **Your themes** always shows a **New theme** tile with the steps in plain words: pick a theme to start from, name it, then change anything. With no themes yet, this is the group's whole content.
- **Built-in themes can be chosen and copied, never edited.** Their menu has **Make a copy** and no Edit, Rename or Delete.
- **A user sees and edits only the themes they made**, on any of their sites. The server checks ownership on every list, read and write. Built-ins are not database rows, so no write request can reach one, and a new theme can't take a built-in's name.
- The message ships with the Design dialog, not before: it must not promise something that can't be done yet. It mentions asking an AI only once phase 5 exists.

### Pages a theme covers

A theme styles three kinds of page, and every preview shows all three:

| Page | Address | What a theme styles |
|---|---|---|
| **Article** | `/field-guide/soil-basics` | Everything in section 1 |
| **Directory** | `/field-guide` | Its title and description, the list of articles, the sections inside it, the empty state |
| **Front page** | `/` | The site's name and description, the list of sections, recent articles |

**Directory pages** follow the same parts as the other pages. Later, in the Design dialog, a theme may also set what each entry shows, its style, the page width and its background.

Extra CSS reaches directory pages through the same named parts as articles, so an author can go past these choices.

## 3. Navigation

Published sites have none today: an article shows "Home / Section", a section page shows "Back to the garden", and a site's home shows nothing.

### Two halves

| Half | Belongs to | Holds |
|---|---|---|
| **What it links to** | The site | Logo, site name, links |
| **How it looks** | The theme | Arrangement, fonts, colors, motion |

They are kept apart so that changing theme never loses a link, and renaming a section never breaks a theme.

**The links start by themselves.** They are the site's top-level sections, in order, so a site has working navigation before its owner does anything. The owner can then reorder, hide or rename a link, or add one to an article or another site. A new section joins the end unless it is hidden.

### The space at the top

Every page has a band across the top that a theme author fills in one of two ways:

1. **Use the theme's own:** Classic puts the name left and links right, Thinketh sets the links between two rules, Growth Rings adds the tree beside the name. More arrangements (none, or one that stays in view) come with the Design dialog.
2. **Design it:** write HTML and CSS for the band, and drop in the site's parts wherever they belong.

| Part | Becomes |
|---|---|
| `<site-home>` | A link home around whatever the author puts inside it: words, a picture, a drawing |
| `<site-logo>` | The logo, already linked home. Thinketh's logo until the owner uploads one |
| `<site-name>` | The site's name, already linked home |
| `<site-links>` | The links above, with the current section marked |
| `<site-breadcrumbs>` | The trail to this page |
| `<site-theme-switch>` | The light/dark button, or nothing if the owner hasn't turned it on |

**The author defines home.** People publish here for their own reasons, so the app doesn't guess what home should be:

- **For the site:** one setting, **Home goes to**. It starts as the site's front page and can be a section, an article or another site's address. A section or article is remembered by its identity, so renaming it doesn't break the link. If it is deleted, home returns to the front page.
- **For one link:** `<site-home href="https://example.com">` goes wherever the author says, whatever the setting is.

The logo, the name and the word Home in the breadcrumbs all follow the setting. If home is a section, the breadcrumbs on that section don't list it twice.

**The signal is the tag.** A band has a way home when it contains `<site-home>`, or a part that includes it: the logo, the name or the breadcrumbs. The app checks that the tag is there, never where it leads. The author is warned in two cases:

1. **On saving:** none of those is in the band.
2. **In the preview:** one is there, but it can't be seen or clicked on desktop, tablet or phone.

An ordinary link the author means as home, without the tag, gets the warning with a suggestion to put it inside `<site-home>`.

**The starting logo is thinketh's, on every address, custom domains included.** It is part of the starting themes, not the credit, which custom domains still never show. A theme the owner makes starts as a copy, so the logo stays until they replace or remove it. A logo uploaded for the site takes its place in every theme.

**What the visitor sees.** Thinketh's logo alone would suggest a link to thinketh.is, so the ready-made arrangements set it beside the site's name as one link, labelled "The Learning Garden, home" on hover and for screen readers. Breadcrumbs start with the word Home.

The server fills the parts in on every page, so an AI never has to copy section names into its HTML, and they can't go stale. Ordinary links are fine beside them.

**The logo is also a CSS variable.** `--site-logo` holds the image and `--site-logo-ratio` its shape, so it can be a mask, a watermark or part of the background as well as a picture in the band. A site may have one logo for light and one for dark. It is uploaded once, for the site, and every theme can use it.

| In CSS | Good for | Limits |
|---|---|---|
| `background-image: var(--site-logo)` | A watermark, a pattern, part of the background | Keeps the logo's own colors |
| `mask-image: var(--site-logo)` with a background color | A one-color logo that follows the theme's light and dark colors | Uses only the logo's shape, so it needs a transparent background. A JPG becomes a solid block, and the author is warned |
| `<site-logo>` in the band | The ordinary case | CSS can size, move and animate the whole logo, not the shapes inside it |

SVG is the best format, then PNG or WebP with a transparent background. The theme decides the display size and `--site-logo-ratio` keeps the proportions.

**Breadcrumbs** show the whole trail, parents included, on articles and sections alike. A theme chooses their separator, letter case, font and color, and whether they sit in the band, above the title, or nowhere.

### Limits

| Limit | Level | Why |
|---|---|---|
| The band has a way home, marked by `<site-home>` or a part that includes it | Guided | Leaving it out is the most common mistake in a free-form header |
| On phones `<site-links>` folds into a Menu button when it doesn't fit, and works without scripts | Fixed | Authors, and AI especially, check desktop first |
| A band that stays in view is at most 96px tall, 64px on phones | Guided | It takes that much from every screen of reading |
| The band can't paint outside itself. Only the menu we provide may open over the page | Fixed | Otherwise it could cover the page with something fake |
| No form fields or password boxes | Fixed | It must not be able to imitate a sign-in |
| Links work by keyboard and show where the focus is | Fixed | Accessibility |

## 4. Boundaries that prevent conflicts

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
| 8 | **Movement never carries the content.** Everything can be read with motion off (section 5) | Accessibility |
| 9 | **Theme CSS can't reach** designed blocks, the credit or keyboard focus outlines | Keeps the page usable whatever a theme does |

Two considerations that aren't rules:

- Designed blocks keep today's sans font. Growth Rings uses a serif for body text, so the two will sit side by side. Phase 1 must show that pairing on real blocks before Growth Rings ships.
- Fonts come from the ones the app already hosts. Loading others from Google would tell Google about each visitor. New fonts can be added to the hosted list.

## 5. Motion

Transitions and animations are part of a theme, not an extra. The credit's growth rings are the reference: they draw themselves in on scroll and turn on hover, in plain CSS.

**Free to use:** hover and focus transitions, entrances, reveals tied to scrolling, drawings that draw themselves, drifting gradients and art, a header that settles as the page scrolls.

| Rule | Level | Why |
|---|---|---|
| Visitors who ask their device for less motion get none. The server adds this to every theme, so an author can't forget it | Fixed | Motion can make people ill |
| Nothing flashes more than three times a second | Fixed | Seizure risk. This one is a safety limit, so it is removed rather than warned about |
| Content is visible without its animation | Fixed | Some browsers don't support scroll effects, and text must never wait for one |
| Hover effects take 150 to 400ms, entrances up to 800ms | Guided | Slower feels like lag |
| Loops behind or beside text are slow and quiet: 8 seconds or longer, low contrast | Guided | Movement at the edge of sight pulls the eye off the words |
| Prefer moving, turning, scaling and fading. Animating size or position in the layout warns | Guided | It makes the page stutter on phones |

## 6. Warnings, and the few things that are removed

**Design problems warn and never block:** low contrast, text outside the recommended ranges, a busy background, a missing phone version. Each names the part, the measured value and a suggested fix. Contrast uses `lib/design/palettes/contrast.ts`.

**Security problems are removed, with a note saying what and why.** The theme still saves. A warning isn't enough here, because the person at risk is the visitor, who never sees it.

| Removed | Because |
|---|---|
| Anything that loads from another site | It would let that site track visitors |
| Anything that covers or replaces the page outside the content area | It could imitate a sign-in form |
| Form fields and password boxes in the top band | They could collect a visitor's details |
| Flashing faster than three times a second | It can cause a seizure |
| Scripts, in any form | `thinketh.is/u/<name>` shares an address with the app, so a script there could act as a signed-in visitor |

**These rules cover a theme's own CSS and HTML, nothing else.**

- **Live Demos are untouched.** A demo is served from its own separate domain with its own policy, which allows outside scripts, fonts and images. The theme cleaner and the published pages' policy never run there. Linking to a demo from an article or the top band is fine.
- **Articles keep what they can do today:** images and videos from other sites, and YouTube and Vimeo players.
- Articles can't show a demo inside the page today. If a block for that is added, the published pages' policy already allows frames from other `https` sites, so themes wouldn't stand in its way.

### When it is cleaned

Any theme author may write CSS and HTML, and an AI may be passing on something it read elsewhere, so safety can't depend on who wrote it. The same cleaner runs at three moments:

| Moment | What happens | Why then |
|---|---|---|
| **Saving** a draft | Cleaned, and anything removed is listed with the reason | The author, or an AI, can fix it while they are working |
| **Publishing** a version | Cleaned again and frozen | What was previewed is exactly what goes live |
| **Showing** the page | Cleaned by the current rules, then sent | A rule added later also protects themes published before it |

The last one is the guarantee. The first two are there to be helpful. The result can be cached by the theme's content and the rules' version, so visitors don't wait for it.

### How it is cleaned

- **CSS** is parsed on the server with a real CSS parser, limited to the page's own area and rebuilt from what is allowed. Text matching isn't good enough. `lightningcss` already comes with Tailwind; check it first.
- **The top band's HTML** is cleaned like an article and placed in the page, because its links have to work. Its CSS is limited to the band.
- **HTML backgrounds** are cleaned like published articles (`lib/domain/content/published-html-sanitizer.ts`), then shown in a sealed frame: no scripts, no clicks, no access to the page.
- **Images and the logo** are uploaded to the site's own storage. `url()` accepts only those and `--site-logo`. An SVG logo goes through `lib/domain/content/svg-sanitizer.ts`.
- **Theme images are served from the page's own address**, not through the public file links (`/f/…`). Those redirect to the storage service, and browsers refuse a redirected image as a CSS mask (tested in Chromium on 2026-12-28: background works, mask is blocked). They are sent with headers that stop a file opened on its own from running anything, and kept under 4 MB, below the hosting limit for one response.
- **The page's policy** (fix 3 in section 9) is the backstop if something still gets through.

## 7. Page sizes: what an AI needs to know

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

## 8. MCP tools

New permission: **Site themes**. It is separate because it changes a public site. MCP has no publishing tools today (related: #364).

| Tool | Does |
|---|---|
| `garden_theme_read` | The site's theme, saved themes, the contract, page sizes, current warnings, and the site's own parts: logo, name, links and sections |
| `garden_theme_create` | Makes a new theme from a copy. The theme to copy is required, and so is a new name |
| `garden_theme_write` | Changes or completely rewrites a theme, as a draft. Returns warnings, anything removed, and the preview link |
| `garden_theme_image` | Adds a logo (light or dark) or background image to the draft: SVG text, image data up to 2 MB, a web address the server downloads, or a file already in the garden |
| `garden_theme_preview` | The preview link, and screenshots of the draft: a real article, a directory page and the front page, on desktop, tablet and phone. Light and dark sit side by side in one image, so a full look is nine images, not eighteen. Any one can be asked for alone at full size, or beside the live theme to see what changed |
| `garden_theme_publish` | Makes the draft live |

**The AI arranges page parts too.** `garden_theme_write` can turn parts on or off and reorder them for each kind of page. The change waits in the draft and goes live on **Publish**, like the rest.

**Writing works three ways.** Name only the parts to change and the rest stays; send a whole theme to replace everything, including its CSS and top band; or replace exact text inside the CSS or HTML, so a small fix doesn't resend all of it. Every way needs the version the AI last read, and is refused if the owner has changed the draft since. The live theme is never touched until Publish.

**Copying is for new designs, not for versions.** AIs tend to save "Theme v2" or "backup" copies before a change. The tool says that versions are kept automatically, and the server refuses a copy whose name only adds a version word, a number or a date to the original's name, pointing to `garden_theme_write` instead. Writing to a starting theme is refused too, pointing to `garden_theme_create`.

**Uploading a logo is new work.** MCP can already put an image file in the garden (`garden_upload_file`), but nothing can make it a site's logo. An image given to the theme tool is copied into the site's theme images, so moving or deleting the original can't break the site, and no other file becomes public. A new logo waits in the draft: it shows in the previews, goes live with Publish, and is covered by Undo.

**The AI looks before it publishes.** `garden_theme_publish` only accepts a draft whose current version has been previewed on all three pages, at all three sizes, in light and dark. The server enforces this, so it doesn't rely on the AI following instructions. If the draft changes, it must be previewed again.

- **The directory page is the site's fullest section.** If the site has little published, sample entries fill it in: with and without a cover, a long title, a section inside, and an empty directory.
- **Every publish is saved as a version**, and the owner can undo it with one click. The owner sees that an AI made the change.
- **If screenshots aren't available,** the AI can still save a draft, and the owner applies it from the Design dialog.
- **Production screenshots need a service switched on:** the home-server browser or the Vercel Sandbox option that Live Demos uses. Check which is on before phase 5. The sandbox costs money.

### Preview links

The owner and the AI look at the same draft through the same link: `thinketh.is/preview/<private code>/field-guide`.

- **The AI passes it on.** Creating, writing and previewing a theme all return the full link as plain text, with a note to give it to the owner, so it works in any AI app.
- **It shows the real site** with the draft theme and draft logo. Links stay inside the preview, so the whole site can be walked through. It is live HTML, so hover effects, motion and phone layouts can be tried, which screenshots can't show.
- **It follows the draft.** Refreshing shows the latest save, and one link lasts through a whole round of changes.
- **It shows only what is already published**, in the new design. Draft articles are never revealed.
- **Anyone with the link can open it**, so the owner can ask for an opinion, and an AI with a browser needs no sign-in. The code can't be guessed. It lasts 7 days, renewed by each change, and the owner can switch it off.
- **Search engines are told to ignore it**, and other sites are never told its address.
- **A small label says "Preview, not live yet"** and names the theme. A theme can't restyle or hide it.
- **The draft is cleaned first**, exactly like a live theme, so a preview is as safe as the real page.
- **It works before a site's own address does**, because it always uses thinketh.is.

Opening the link doesn't count as the look an AI must take before publishing, because the server can't tell what was seen. Only the screenshots count. If those aren't available, the owner opens the link and publishes.

Nothing like this exists for published pages today. The database has an unused table for previewing single articles, which doesn't fit a whole site. Live Demos has private draft links, whose code format can be reused.

## 9. Fixes first (shipped in #403)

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

## 10. Phases

**Phase 1: one frame for every site.** No database change.

- 1a. **Built.** Every published page uses the same frame (`components/public/PublishedFrame.tsx`, `lib/features/theme/site-theme.ts`) on both kinds of address: no app menu bar on `/u/` sites, home pages in light and dark, pages that follow the visitor's device, and the owner's switch for a light/dark button.
- 1b. **Built.** Published pages take their colors from theme roles, not fixed values, and ignore the look a signed-in visitor chose for the app.
- 1c. **Built.** The top band, links from sections, the Home setting and full breadcrumbs.
- 1d. **Built.** Page parts, with page numbers, and sections inside sections.
- 1e. **Built.** The three starting themes, on all three kinds of page.

**Phase 2: descriptions and tags.**
- **Decided:** an article that's already published shows an introduction only after its owner adds a description and updates the article.
- **Description:** one short plain-text field on any item, up to 280 characters (the limit databases already use). It isn't a publishing feature: it can be a note to yourself or your team.
  - **Adding one:** **+ Description** sits to the right of the title. It appears when the title area is hovered or focused, and stays visible while the title is being edited, which is also how phones reach it. It must not move the title, and clicking it while renaming saves the new title first. It goes away once there is a description.
  - **Showing it:** directly under the title and above the path line, the same order as a published page. Click it to edit. Saving it blank removes it.
  - **Space:** nothing is rendered when it's empty, so there is no gap. Otherwise it is only as tall as its text, up to two lines (one in small panes and on phones), then "…". The title area doesn't scroll away with the note, so an unlimited description would cost reading space all the time. The field grows with the text while editing, where all of it is visible.
  - **Side rail:** see Overview below. Never in between the rail's own rows.
  - **Databases and saved links** already have descriptions. Use those; no item ends up with two. The AI Context summary stays separate, since AI writes that one.
  - **Going public:** a description may be internal, so it never becomes public unnoticed. The Publish window shows it as the introduction, filled in, and the owner can reword or clear it for readers without changing their own. An update that would change the public text shows it first.
  - **Published use:** the introduction under the title, article cards, and shared links. `BlogPostPayload.excerpt` already renders in these places and nothing fills it. Other content types need the same.
- **Chore: the outline moves into Context.** The Outline tab stops being a tab of its own. Notes show their headings and chats their outline inside the Context tab. Outline is the rail's default tab today (`DEFAULT_RIGHT_SIDEBAR_TAB`), so saved tab choices must move to Context.
  - **Decided: one Overview view** holds the description at the top and the outline below, first in the icon row and open by default. The outline stays as quick to reach as today, and the description gets a home in the rail without an icon of its own. Items without an outline show only the description. This puts AI Context second.
- It also helps AI: search results can show the description instead of reading the whole note, which costs less.
- **Tags:** published tags exist in the database, but nothing in the app sets them. None of the 84 published items has any, while 2 of the 83 live notes have ordinary tags. The Publish dialog will show the note's own tags and let the owner choose which are public. Tags are never made public automatically.

**Phase 3: Design dialog.** Opens from a site's ⋯ menu, preview left and controls right. The preview switches between an article, a directory page and the front page, and between before and after. **Open full preview** opens the preview link, and **Copy preview link** shares it. Pick, adjust, see warnings, apply, undo. Includes background layers, images, the logo, and the order of the links.

**Phase 4: designed CSS and HTML.** Extra CSS, the author's own top band, moving art and HTML backgrounds. The policy in fix 3 must be enforcing by then, and the cleaner gets the same attack check as articles.

**Phase 5: AI.** The MCP tools in section 8, and the same tools in the garden's own chat. It comes after phase 4 so that an AI starts with the full freedom of a designer, not only the controls.

**Built (2026-12-28), and what differs from the above:**
- "+ Description" is on the note title only, because only the note editor has a shared title header. Folders, files and other items add it in Overview.
- A live article with no introduction asks before adding the note's description when it is re-published, and asks once per description.
- Not built yet: showing the description to AI in search results.

**Phases 3 to 5, built (2026-12-30), and what differs from the above:**
- The garden's chat has six matching tools (`read_site_theme` to `publish_site_theme`, `lib/domain/ai/tools/theme-tools.ts`). Publishing from chat also pauses for the owner's approval. A model that can't see pictures gets the preview link only, so it can't publish.
- MCP and chat share `lib/domain/publishing/themes/server/ai.ts`, so their rules can't drift.
- Screenshots use the Live Demos browser service, then Vercel Sandbox, then (in development only) a local browser. Production has the sandbox switched on; each preview costs a sandbox run. Not yet tried in production.
- A directory or article page with little in it is shown with sample entries.
- Phase 4's enforced security policy and phase 5 ship together. Merge only after reading about a week of production `csp:violation` logs (from about 2027-01-04).
- Not built: a different layout per section (asked for by nobody yet; section 13).

## 11. Database changes

Two migrations, both run by the owner:

- **Phase 2:** a description on `ContentNode`, so any kind of item can have one.
- **Phase 3:** saved themes and their versions, preview links, following Live Demos' saved releases, the active version on each site, and the site's logo and links.

Phase 1 needs none: the chosen starting theme and the Home setting fit in the per-site appearance setting that holds the credit switch and the light/dark switch.

## 12. Reused, not rebuilt

| From | Used for |
|---|---|
| `lib/design/palettes/` | Theme format, contrast checks |
| Live Demos `lib/preflight.ts` | The shape of warnings |
| Live Demos `server/render.ts` | Screenshots |
| Live Demos releases | Versions and undo |
| Live Demos `lib/token.ts` | Preview link codes |
| The `basePath` that `/u/` sites use | Keeping links inside a preview |
| `lib/domain/mcp/tools/demos.ts` | Tool structure, refusing to overwrite a newer edit |
| `lib/domain/ai/image/` | Generated backgrounds |
| Live Demos' separate domain | Interactive HTML, later |

## 13. Out of scope

- The personal site's hand-built pages. Its published articles and sections can be themed.
- Different themes per section.
- Interactive HTML (see the ticket).
- Theming designed blocks.

## 14. Open questions

1. None open.
