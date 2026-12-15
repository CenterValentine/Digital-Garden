import type { ReactNode } from "react";
import { PersonalHeader } from "./PersonalHeader";

/**
 * Published content (path listings and articles) on davidvalentine.org, framed
 * like the hand-built personal pages: the PersonalHeader gives the way back one
 * level up (article → its path → the garden) instead of a lone pill.
 *
 * Only the personal tenant gets this (see app/(public)/[...path]/page.tsx);
 * every other published site renders exactly as before. The content keeps its
 * own font (`.pp-published`), and the header's toggle flips `.dark` as well as
 * data-theme, so the article's Tailwind colors follow it.
 */
export function PersonalPublishedShell({
  crumb,
  backHref,
  backLabel,
  children,
}: {
  crumb: string;
  backHref?: string;
  backLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className="personal-home public-route personal-page pp-published">
      <PersonalHeader crumb={crumb} backHref={backHref} backLabel={backLabel} />
      {children}
    </div>
  );
}
