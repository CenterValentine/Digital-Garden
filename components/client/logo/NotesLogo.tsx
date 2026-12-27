"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { isNativeShell } from "@/lib/mobile-bridge/client";
import ThinkethLockup from "./ThinkethLockup";

/**
 * NotesLogo - the logo in the IDE's navbar.
 *
 * It is the home page's logo: the shared ThinkethLockup (the engraving bare, painted in the
 * theme's ink, with the wordmark, the tagline and a horizon line the tree stands on). It used
 * to be a gold-ring medallion around a circle-clipped drawing; the ring, the two opaque
 * day/night drawings and the clip are gone, so the logo follows the chosen Look and the
 * light/dark mode through the `ink` role instead of swapping pictures.
 *
 * This file keeps only what is the IDE's own: where "home" goes in the native shell.
 */
export default function NotesLogo() {
  const router = useRouter();

  return (
    <Link
      href="/"
      // In the native shell, "home" means the /mobile launcher, not the public
      // site root (which just re-resolves into the workspace for a signed-in
      // user — a dead button). Runtime intercept keeps the server-rendered
      // href stable, so there's no hydration mismatch.
      onClick={(e) => {
        if (isNativeShell()) {
          e.preventDefault();
          router.push("/mobile");
        }
      }}
      // A flex box as tall as the bar, so the tree and the horizon line sit on its bottom edge.
      className="flex self-stretch text-ink no-underline"
      // No aria-label: the wordmark text names the link, and WCAG 2.5.3 (Label in Name) wants
      // the accessible name to contain the visible text. The old "Digital Garden Home" label
      // did not, so axe's label-content-name-mismatch would rise in every IDE census state.
    >
      <ThinkethLockup size="compact" />
    </Link>
  );
}
