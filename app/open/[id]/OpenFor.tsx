import { prisma } from "@/lib/database/client";
import { isOpenIn, type OpenInPreference } from "@/lib/domain/content/open-link-preferences";
import { getUserSettings } from "@/lib/features/settings/operations";
import { getCurrentSession } from "@/lib/infrastructure/auth";
import { OpenLauncher } from "./OpenLauncher";

/**
 * The server half shared by `/open/<id>` and `/open/<id>/w/<workspace>`: who is
 * asking, whether the item is in their account, and what they chose in Settings →
 * Links. `contentId` and `workspace` arrive already validated by the page (a UUID,
 * and a UUID or `main`); this reads nothing about the workspace, so the launcher
 * still reveals nothing before the workspace itself loads.
 */
export async function OpenFor({ contentId, workspace }: { contentId: string; workspace: string | null }) {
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

  return <OpenLauncher contentId={contentId} workspace={workspace} inThisAccount={inThisAccount} openIn={openIn} />;
}
