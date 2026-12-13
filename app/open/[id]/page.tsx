/**
 * The launcher: `/open/<uuid>` (MCP-APPS-PLAN §1.1, D2, D15).
 *
 * Tries the desktop app first, then continues in the web workspace. It reveals
 * nothing about the item: no title, type or existence before the workspace itself
 * loads (which requires sign-in). A signed-in visitor learns only whether the item
 * is in THIS account, so a link from the wrong account says so instead of failing
 * as a bare "not found"; the answer is the same for "someone else's" and "no such
 * item", so it leaks no existence either.
 *
 * Not a protected prefix in proxy.ts on purpose: handing off to the desktop app
 * needs no browser session (the app has its own).
 *
 * A top-level `open/` segment shadows a published page at `/open/…` (the same is
 * true of `/f`, `/u`, `/share`); a non-UUID here is a 404.
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/database/client";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { isOpenIn, type OpenInPreference } from "@/lib/domain/content/open-link-preferences";
import { getUserSettings } from "@/lib/features/settings/operations";
import { getCurrentSession } from "@/lib/infrastructure/auth";
import { OpenLauncher } from "./OpenLauncher";

export const metadata: Metadata = {
  title: "Opening in Digital Garden",
  robots: { index: false, follow: false },
};

interface Params {
  params: Promise<{ id: string }>;
}

export default async function OpenPage({ params }: Params) {
  const { id: raw } = await params;
  const contentId = normalizeContentId(raw);
  if (!contentId) notFound();

  const session = await getCurrentSession();
  let inThisAccount: boolean | null = null;
  // The signed-in person's "Open garden links in" choice (Settings → Links &
  // Desktop). Null when signed out: the launcher is public, so it falls back to
  // what this browser remembers.
  let openIn: OpenInPreference | null = null;
  if (session) {
    const [owned, settings] = await Promise.all([
      prisma.contentNode.findFirst({
        where: { id: contentId, ownerId: session.user.id, deletedAt: null },
        select: { id: true },
      }),
      getUserSettings(session.user.id),
    ]);
    inThisAccount = owned !== null;
    openIn = isOpenIn(settings.links?.openIn) ? settings.links.openIn : null;
  }

  return <OpenLauncher contentId={contentId} inThisAccount={inThisAccount} openIn={openIn} />;
}
