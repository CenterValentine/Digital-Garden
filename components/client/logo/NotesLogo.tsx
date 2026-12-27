"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { isNativeShell } from "@/lib/mobile-bridge/client";

/**
 * NotesLogo - Minimal logo for the notes navbar
 *
 * Gold ring medallion (56px) around the Thinketh neuron tree, the same drawing
 * the home page header and the Mac app icon use (desktop/scripts/make-icon.mjs).
 *
 * Two drawings, one per theme: the pencil sketch on cream in light mode, the
 * chalk-on-black one in dark mode. Both are opaque squares, so the circular clip
 * turns each into a coin inside the ring. They are ~1 MB originals; next/image
 * serves a ~44 px rendition, so the navbar never downloads the full file. The
 * `dark:` variant follows the `.dark` class the pre-hydration theme script sets,
 * so the right drawing shows on first paint with no flash.
 *
 * Replaced the inline-SVG mark (StaticCompactLogo), which rendered as a single
 * dot here.
 */
const DISPLAY_SIZE = 44;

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
      className="flex items-center gap-3 group no-underline"
      // No aria-label: the wordmark text below names the link, and WCAG 2.5.3
      // (Label in Name) wants the accessible name to contain the visible text.
      // The old "Digital Garden Home" label did not, so axe's
      // label-content-name-mismatch would rise in every IDE census state.
    >
      {/* Medallion ring */}
      <div className="h-14 w-14 rounded-full border-2 border-gold-primary flex items-center justify-center transition-transform group-hover:scale-105 bg-[var(--background)] shadow-[inset_0_0_0_1px_rgba(139,105,20,0.25)]">
        {/* Circular clip sized to the final display size */}
        <div
          className="relative overflow-hidden rounded-full"
          style={{ width: DISPLAY_SIZE, height: DISPLAY_SIZE }}
        >
          {/* Decorative: the wordmark beside it names the link. Eager: it is in
              the fixed navbar, above the fold on every page. */}
          <Image
            src="/images/logo-tree-day.png"
            alt=""
            fill
            sizes={`${DISPLAY_SIZE}px`}
            loading="eager"
            draggable={false}
            className="object-cover dark:hidden"
          />
          <Image
            src="/images/logo-tree-night.png"
            alt=""
            fill
            sizes={`${DISPLAY_SIZE}px`}
            loading="eager"
            draggable={false}
            className="hidden object-cover dark:block"
          />
        </div>
      </div>
      {/* The thinketh lockup, set like the marketing nav's: a Newsreader wordmark over a
          spaced mono tagline. Colours are the theme role `ink`, never fixed values, so
          every palette (Classic, Thinketh and its accents) and the light/dark switch
          repaint it on their own; scripts/validate-migrated-regions.ts keeps it so.
          Both lines use `ink`, the role the rest of this bar's text uses, not
          `ink-heading`. The wordmark first used `ink-heading`; in the colour census's
          light ide:workspace-settings state (a dialog's scrim open over this bar) that
          raised an axe color-contrast violation main does not have, and the bar's other
          `ink` text passes in that same state.
          On narrow bars it is hidden visually with sr-only, not display:none, so the
          link keeps its text name at every width. */}
      <span className="flex flex-col gap-[5px] leading-none">
        <span
          className="text-ink max-sm:sr-only"
          style={{ fontFamily: "var(--font-newsreader), Georgia, serif", fontSize: 22, letterSpacing: "-0.01em" }}
        >
          thinketh
        </span>
        <span
          className="text-ink max-md:sr-only text-[9.5px] uppercase tracking-[0.16em]"
          style={{ fontFamily: "var(--font-jetbrains-mono), ui-monospace, monospace" }}
        >
          Digital knowledge garden
        </span>
      </span>
    </Link>
  );
}
