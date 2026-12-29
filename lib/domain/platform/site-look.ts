/** What a site's owner chose for how it looks. Read it with the helpers in site-brand.ts. */
import { getUserSettings } from "@/lib/features/settings/operations";
import type { SiteLook } from "./site-brand";

export async function readSiteLook(site: { ownerId: string; tenantId: string }): Promise<SiteLook | undefined> {
  const settings = await getUserSettings(site.ownerId);
  return settings.siteAppearance?.sites?.[site.tenantId];
}
