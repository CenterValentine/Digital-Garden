/**
 * For anyone without access nothing renders: no click area on the bar, and the
 * garden's code is never requested.
 */

import { getPlatformSetting } from "@/lib/domain/platform-settings/service";
import { GardenHost } from "../components/GardenHost";
import { EMPTY_GARDEN_JOURNAL } from "../journal";
import { getGardenAccess } from "./access";

export async function GardenGate() {
  const { allowed, isOwner } = await getGardenAccess();
  if (!allowed) return null;
  // The journal is the owner's; others neither read nor write it.
  const journal = isOwner ? await getPlatformSetting("garden.journal") : EMPTY_GARDEN_JOURNAL;
  return <GardenHost canEdit={isOwner} initialJournal={journal} />;
}
