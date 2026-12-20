/**
 * Pricing tiers and FAQ for thinketh.is. Tier fields follow the publishing
 * `pricingCard` block attrs (tierName, price, period, description, features,
 * ctaLabel, ctaUrl, highlighted) so the same data can feed that block later.
 * Prices are a preview (the page says so); billing's phase wires the CTAs to
 * Checkout.
 */
export type Billing = "monthly" | "yearly";

export interface PricingTier {
  tierName: string;
  description: string;
  /** Display price per billing period, e.g. "$10". */
  price: Record<Billing, string>;
  period: string;
  note: Record<Billing, string>;
  featuresHeading: string;
  features: readonly string[];
  ctaLabel: string;
  ctaUrl: string;
  highlighted: boolean;
}

export const TIERS: readonly PricingTier[] = [
  {
    tierName: "Seed",
    description: "For a personal garden, tended by hand.",
    price: { monthly: "Free", yearly: "Free" },
    period: "",
    note: { monthly: "forever", yearly: "forever" },
    featuresHeading: "Includes",
    features: [
      "Unlimited notes, links and tags",
      "Daily pages, search, flashcards",
      "Connect ChatGPT, Claude, Gemini or a local model",
      "Built-in assistant with your own AI key",
      "One site at yourname.thinketh.is",
      "1 GB file storage",
    ],
    ctaLabel: "Start your garden",
    ctaUrl: "/sign-up",
    highlighted: false,
  },
  {
    tierName: "Garden",
    description: "For people who let the assistant do the standing work.",
    price: { monthly: "$10", yearly: "$8" },
    period: "/ month",
    note: { monthly: "billed monthly", yearly: "billed $96 yearly" },
    featuresHeading: "Everything in Seed, plus",
    features: [
      "Charters and scheduled runs",
      "Browser bridge and clipper",
      "Your own domain, up to 3 sites",
      "20 GB storage, or bring your own bucket",
    ],
    ctaLabel: "Start your garden",
    ctaUrl: "/sign-up",
    highlighted: true,
  },
  {
    tierName: "Grove",
    description: "For teams whose ideas grow in conversation.",
    price: { monthly: "$16", yearly: "$13" },
    period: "/ seat / month",
    note: { monthly: "billed monthly · from 2 seats", yearly: "billed $156 per seat yearly" },
    featuresHeading: "Everything in Garden, plus",
    features: [
      "Live co-editing and shared charters",
      "Shared gardens with permissions",
      "Team approval queue for sensitive runs",
      "Priority email support",
    ],
    ctaLabel: "Talk to us",
    ctaUrl: "/contact?topic=teams",
    highlighted: false,
  },
];

export interface FaqItem {
  q: string;
  a: string;
}

export const LIVE_FAQ: readonly FaqItem[] = [
  { q: "Can I change plans later?", a: "Yes, at any time. Upgrades apply right away; downgrades take effect at the end of the billing period. Your notes are never touched." },
  { q: "What happens to my notes if I stop paying?", a: "They stay. Your garden drops to Seed, published sites move back to your thinketh.is address, and you can export everything to plain Markdown whenever you like." },
  { q: "Do I need an AI subscription?", a: "You need an API key from a provider you trust, or a local model. Writing, linking, search and flashcards all work without one." },
  { q: "Do you offer discounts?", a: "Students, educators and nonprofits get Garden at half price. Write to contact@thinketh.is from your school or organization address." },
];

export const WAITLIST_FAQ: readonly FaqItem[] = [
  { q: "How long until I get in?", a: "We open places in small groups so each garden gets proper attention. Your invitation arrives by email as soon as your place is ready." },
  { q: "Can my team enroll together?", a: "Yes. Choose \"A team\" when you request access and we will invite everyone at once." },
  { q: "Do I need an AI subscription?", a: "You need an API key from a provider you trust, or a local model. Writing, linking, search and flashcards all work without one." },
  { q: "Can I use it before my invitation?", a: "Thinketh is open source. You can run it on your own server today, with every feature." },
];
