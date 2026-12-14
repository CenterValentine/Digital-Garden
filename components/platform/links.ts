/**
 * Link data shared by the Thinketh nav, footer and pages. One list, so the
 * nav's Product panel, the mobile sheet and the footer never drift apart.
 *
 * Sign-in / sign-up / privacy / terms are RELATIVE: they land on whichever
 * host the visitor is on (both thinketh.is and davidvalentine.org serve the
 * app — the both-domains rule).
 */
import type { PricingMode } from "@/lib/domain/platform/pricing-mode";

export type PlatformPage =
  | "home"
  | "about"
  | "models"
  | "pricing"
  | "contact"
  | "docs"
  | "book"
  | "legal";

export const GITHUB_URL = "https://github.com/CenterValentine/Digital-Garden";
export const GITHUB_ISSUES_URL = `${GITHUB_URL}/issues`;
export const CONTACT_EMAIL = "contact@thinketh.is";

export const PRODUCT_ITEMS = [
  { title: "Scribe AI", line: "The built-in assistant that reads and writes in your garden.", href: "/#assistant" },
  { title: "Charters", line: "Multi-step AI prompts that run once or on a schedule.", href: "/#charters" },
  { title: "Supported models", line: "Hundreds of models from every major AI company.", href: "/models" },
  { title: "Ownership", line: "Host it with us, or keep every piece in accounts you own.", href: "/#connect" },
  { title: "Publishing", line: "Turn any note into a page at your own address.", href: "/#publish" },
  { title: "Everything inside", line: "All features, in 8 principles.", href: "/#contents" },
] as const;

export function pricingLink(mode: PricingMode): { label: string; href: string } {
  return mode === "waitlist"
    ? { label: "Early access", href: "/pricing" }
    : { label: "Pricing", href: "/pricing" };
}

/** The primary call to action: sign up when pricing is live, else join the waitlist. */
export function primaryCta(mode: PricingMode): { label: string; href: string } {
  return mode === "waitlist"
    ? { label: "Request access", href: "/pricing#enroll" }
    : { label: "Sign up", href: "/sign-up" };
}

/**
 * "Start your garden" — the landing hero and every finale. Sign-up only opens
 * with live pricing; until then the same button leads to the early-access form.
 */
export function gardenCta(mode: PricingMode): { label: string; href: string } {
  return mode === "waitlist"
    ? { label: "Request early access", href: "/pricing#enroll" }
    : { label: "Start your garden", href: "/sign-up" };
}
