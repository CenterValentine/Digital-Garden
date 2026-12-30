/**
 * Decides on the server who gets the garden. For anyone else nothing renders: no
 * click area on the bar, and the garden's code is never requested.
 */

import { getCurrentSession } from "@/lib/infrastructure/auth/middleware";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { GardenHost } from "../components/GardenHost";
import { EMPTY_GARDEN_JOURNAL } from "../journal";

export async function GardenGate() {
  const session = await getCurrentSession();
  if (!session) return null;
  const isOwner = session.user.role === "owner";
  if (!isOwner && (await getPlatformSetting("garden.access")) !== "everyone") return null;
  // The journal is the owner's; others neither read nor write it.
  const journal = isOwner ? await getPlatformSetting("garden.journal") : EMPTY_GARDEN_JOURNAL;
  return <GardenHost canEdit={isOwner} initialJournal={journal} />;
}
