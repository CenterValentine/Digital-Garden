---
date: 2026-12-30
branch: feat/themes-finish-audit
---

**December 30, 2026** *(branch `feat/themes-finish-audit`; no migration)*: **The Thinketh audit list, finished.** After the settings slice the audit left 247 items that read worse under Thinketh than under Classic, 215 of them on `/design-system` and 32 in the product. This clears the 32 and puts the editor's custom blocks under the census. The re-audit reads **0 must-fix**.

- `/design-system` is a showcase of Classic's own swatches. Its census state is marked `classicOnly`, so an audit of another look skips it and says so; Classic's baseline still guards it.
- Placeholders: one base rule makes them 70% of the field's own text color, not Tailwind's 50% (about 3.2:1 on a light field). It follows the field's own color, so a dark field stays right, and an explicit `placeholder:text-*` class still wins.
- Classic's `on-gold` (the label on a gold button) was 2.99:1 on the lightest stop and 2.42:1 on the darkest. It is now `#18222B`, and the palette gate checks Classic's gold fills. Putting the old color back fails the gate 7 ways.
- The editor body: links, the tip, warning and danger callout titles, the "Done task" strikethrough and code blocks now read on a light page. Code blocks are a dark panel there; the three syntax colors that failed are lighter inside the editor only, because the AI chat shares the unscoped `.hljs-*` rules on light grounds.
- Smaller fixes: the folder "Add notes" line, the mobile landing's muted lines, two site-pages lines, and the avatar, which is a solid gold disc with the `on-gold` letter (gold on a 20% tint of itself could never pass).
- The gallery's first audit found 9 more: the tab labels and `+`, the table of contents title and chevron, the pull quote, and the fold chevron (editor node views with inline colors and light-only CSS), fixed so they follow the palette in both modes, and two habit-tracker buttons that read the dev PR pill as their ground. The census ground screenshot now hides `[data-dev-chrome]`.
- Coverage: `ide-note:blocks` measures one of each custom block that renders the same every time. The "/" menu and the selection toolbar are not states: both are fixed dark panels, and typing "/" would edit the note other states read.

Left for later: about 140 settings groups that fail the same way in Classic, the app shell, AI chat, and the new-account stamp, which waits for a clean audit.
