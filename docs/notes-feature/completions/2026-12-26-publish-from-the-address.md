---
date: 2026-12-26
branch: fix/publish-destination
pr: 392
---

**December 26, 2026** *(branch `fix/publish-destination`, PR #392; no migration, new gate `publishing:destination:check`)* — Publishing a note asks one question, "Where?". Choosing a section chooses the site, a new section can be named on the spot, and Publish goes live in one step and then opens the page to confirm it. Before, site and path were separate fields that could disagree, which left an article "Published" at no address. Renaming or moving a live article now keeps its old address working. Next: the Publishing panel as a site map.
