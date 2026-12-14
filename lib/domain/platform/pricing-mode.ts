import "server-only";
import { cache } from "react";
import { getPlatformSetting } from "@/lib/domain/platform-settings/service";

/**
 * Whether thinketh.is shows live pricing or the early-access waitlist.
 *
 * The owner's `thinketh.livePricing` switch (Admin → Thinketh), read
 * server-side and passed down to the nav, footer and pricing page. Defaults to
 * `waitlist` until billing ships (THINKETH-REBRAND-PLAN.md D2); never throws —
 * the marketing site renders even when the database can't answer.
 */
export type PricingMode = "live" | "waitlist";

/** Deduped per request: the shell, the page and its finale all ask. */
export const getPricingMode = cache(async (): Promise<PricingMode> => {
  return (await getPlatformSetting("thinketh.livePricing")) ? "live" : "waitlist";
});
