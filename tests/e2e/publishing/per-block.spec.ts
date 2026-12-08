/**
 * Publishing per-block visual regression coverage.
 *
 * Iterates `PUBLISHING_FIXTURE_BLOCKS` and snapshots each block via the
 * synthetic fixture route at `/test/publishing-fixtures/<block>`. The route
 * mounts `<TipTapContent>` directly so the rendered markup matches what a
 * real published page at `/(public)/[...path]` would produce for that block.
 *
 * Status: hard-gate target. Failures here should block merge — see CI
 * workflow `publishing-visual.yml` (TODO: add).
 *
 * To add a new block: see `tests/e2e/_fixtures/publishing/index.ts`.
 */

import { test, expect } from "../_fixtures/theme";
import { PUBLISHING_FIXTURE_BLOCKS } from "../_fixtures/publishing";

// AUDIT FINDING: `.public-prose [data-block-type]` starts at opacity:0 on
// the published surface, and client-side JS toggles `.block-revealed` to
// trigger a fade-in animation. With Playwright's animations disabled (the
// right default for snapshot stability), blocks stay invisible. We override
// the reveal pattern here so snapshots capture the *intended* steady state.
// Flagged separately as a finding for the audit's horizontal-consistency pass.
const REVEAL_OVERRIDE_CSS = `
  .public-prose [data-block-type],
  .public-prose [data-block-type].block-revealed {
    opacity: 1 !important;
    animation: none !important;
    transform: none !important;
  }
`;

// Compile the fixture route before any browser opens it. CI's webServer is
// "ready" once `/` answers, but `/test/publishing-fixtures/[block]` is still
// uncompiled in dev; the first navigations then raced Turbopack's first
// compile and aborted (`net::ERR_ABORTED; maybe frame was detached?`),
// failing each worker's first test with no pixel diff (PR #343, 2026-12-08).
// Plain HTTP, so nothing is navigating while it compiles. Once per worker.
test.beforeAll(async () => {
  test.setTimeout(150_000);
  const baseURL = test.info().project.use.baseURL;
  const url = `${baseURL}/test/publishing-fixtures/${PUBLISHING_FIXTURE_BLOCKS[0]}`;
  const deadline = Date.now() + 140_000;
  while (Date.now() < deadline) {
    const response = await fetch(url).catch(() => null);
    if (response?.ok) {
      await response.text();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`the fixture route never answered: ${url}`);
});

for (const block of PUBLISHING_FIXTURE_BLOCKS) {
  test(`publishing block: ${block} renders consistently`, async ({
    page,
    themedGoto,
  }) => {
    await themedGoto(`/test/publishing-fixtures/${block}`);
    await page.addStyleTag({ content: REVEAL_OVERRIDE_CSS });

    // The root layout adds a NavBar, so a page-level screenshot would
    // capture the nav and the block could end up below the viewport.
    // Snapshot the block wrapper directly — same content, smaller PNG,
    // and immune to nav-chrome diffs from unrelated work.
    const wrapper = page.locator(`[data-publishing-fixture="${block}"]`);
    await expect(wrapper).toBeVisible();
    await wrapper.scrollIntoViewIfNeeded();

    // Several publishing blocks emit <img loading="lazy"> in their server
    // render. IntersectionObserver can defer those past the snapshot
    // moment, leaving the bounding box correct but the pixels empty.
    // decode() forces rasterization; catch() swallows broken-image errors
    // so a single bad src doesn't fail the wait.
    await page.evaluate(() =>
      Promise.all(
        Array.from(document.images, (img) => img.decode().catch(() => undefined)),
      ),
    );

    await expect(wrapper).toHaveScreenshot(`${block}.png`);
  });
}
