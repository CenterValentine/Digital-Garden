/** Who gets the garden, decided in one place on the server. */

import { getCurrentSession } from "@/lib/infrastructure/auth/middleware";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";

export interface GardenAccess {
  allowed: boolean;
  isOwner: boolean;
}

export async function getGardenAccess(): Promise<GardenAccess> {
  const session = await getCurrentSession();
  if (!session) return { allowed: false, isOwner: false };
  const isOwner = session.user.role === "owner";
  return { allowed: isOwner || (await getPlatformSetting("garden.access")) === "everyone", isOwner };
}
