/**
 * Whether this site's owner left the "Grown in thinketh" credit on. Call it only
 * after `showsThinkethColophon` says the address could carry one, so custom
 * domains cost no query.
 */
import { getUserSettings } from "@/lib/features/settings/operations";
import { siteShowsCredit } from "./site-brand";

export async function readShowsCredit(site: { ownerId: string; tenantId: string }): Promise<boolean> {
  const settings = await getUserSettings(site.ownerId);
  return siteShowsCredit(settings.siteAppearance?.sites?.[site.tenantId]);
}
