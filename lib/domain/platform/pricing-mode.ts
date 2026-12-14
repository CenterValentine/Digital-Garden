import "server-only";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";

/**
 * Whether thinketh.is shows live pricing or the early-access waitlist.
 *
 * An owner setting (PlatformSetting row), read server-side and passed down to
 * the nav, footer and pricing page. Defaults to `waitlist` until billing
 * ships (THINKETH-REBRAND-PLAN.md D2). Stripe's phase flips it.
 */
export type PricingMode = "live" | "waitlist";

export const PRICING_MODE_KEY = "thinketh.pricingMode";
export const DEFAULT_PRICING_MODE: PricingMode = "waitlist";

export function parsePricingMode(value: unknown): PricingMode {
  if (value && typeof value === "object" && "mode" in value) {
    const mode = (value as { mode: unknown }).mode;
    if (mode === "live" || mode === "waitlist") return mode;
  }
  return DEFAULT_PRICING_MODE;
}

export async function getPricingMode(): Promise<PricingMode> {
  try {
    const row = await prisma.platformSetting.findUnique({ where: { key: PRICING_MODE_KEY } });
    return parsePricingMode(row?.value);
  } catch {
    // The marketing site must render even when the database is unreachable.
    return DEFAULT_PRICING_MODE;
  }
}

export async function setPricingMode(mode: PricingMode, userId: string): Promise<PricingMode> {
  const value = { mode } as unknown as Prisma.InputJsonValue;
  await prisma.platformSetting.upsert({
    where: { key: PRICING_MODE_KEY },
    update: { value, updatedById: userId },
    create: { key: PRICING_MODE_KEY, value, updatedById: userId },
  });
  return mode;
}
