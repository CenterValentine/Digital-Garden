"use client";

import { useState } from "react";
import { TIERS, type Billing } from "./data";

/** Monthly/Yearly toggle + the three tiers in one bordered panel (live pricing). */
export function PricingTiers() {
  const [billing, setBilling] = useState<Billing>("monthly");
  return (
    <>
      <div className="th-billing-wrap">
        <div className="th-billing" role="group" aria-label="Billing period">
          {(["monthly", "yearly"] as const).map((b) => (
            <button key={b} type="button" aria-pressed={billing === b} onClick={() => setBilling(b)}>
              {b === "monthly" ? "Monthly" : "Yearly"}
            </button>
          ))}
        </div>
      </div>
      <section className="th-tiers-section">
        <div className="th-tiers">
          {TIERS.map((tier) => (
            <article key={tier.tierName} className={tier.highlighted ? "th-tier th-tier-featured" : "th-tier"}>
              <div className="th-tier-head">
                <span className="th-tier-name">{tier.tierName}</span>
                {tier.highlighted ? <span className="th-tier-badge">Recommended</span> : null}
              </div>
              <p className="th-tier-desc">{tier.description}</p>
              <div className="th-tier-price">
                <span className="th-tier-amount">{tier.price[billing]}</span>
                {tier.period ? <span className="th-tier-period">{tier.period}</span> : null}
              </div>
              <div className="th-tier-note">{tier.note[billing]}</div>
              <a href={tier.ctaUrl} className={tier.highlighted ? "th-tier-cta th-tier-cta-primary" : "th-tier-cta"}>
                {tier.ctaLabel}
              </a>
              <div className="th-tier-includes">{tier.featuresHeading}</div>
              <ul className="th-tier-features">
                {tier.features.map((f) => (
                  <li key={f}>
                    <span aria-hidden="true">✓</span>
                    {f}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
