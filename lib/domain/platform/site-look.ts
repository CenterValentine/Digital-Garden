/** What a site's owner chose for how it looks. Read it with the helpers in site-brand.ts. */
import { cache } from "react";
import { getUserSettings } from "@/lib/features/settings/operations";
import type { SiteLook } from "./site-brand";

const settingsOf = cache(getUserSettings);

export async function readSiteLook(site: { ownerId: string; tenantId: string }): Promise<SiteLook | undefined> {
  const settings = await settingsOf(site.ownerId);
  return settings.siteAppearance?.sites?.[site.tenantId];
}
