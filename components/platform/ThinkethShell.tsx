/**
 * The frame every thinketh.is page renders in: the always-dark `.thinketh`
 * root (tokens + scoped styles), nav, footer and the scroll-reveal observer.
 * Server component; the pricing mode is read here once per request.
 */
import type { ReactNode } from "react";
import { getPricingMode, type PricingMode } from "@/lib/domain/platform/pricing-mode";
import { ThinkethNav } from "./ThinkethNav";
import { ThinkethFooter } from "./ThinkethFooter";
import { RevealObserver } from "./RevealObserver";
import { gardenCta, type PlatformPage } from "./links";
import "./thinketh.css";

export async function ThinkethShell({
  current,
  children,
  pricingMode,
}: {
  current: PlatformPage;
  children: ReactNode;
  /** Pass when the page already read it, to skip a second lookup. */
  pricingMode?: PricingMode;
}) {
  const mode = pricingMode ?? (await getPricingMode());
  return (
    <div className="thinketh">
      <ThinkethNav pricingMode={mode} current={current} />
      <div className="th-main">{children}</div>
      <ThinkethFooter pricingMode={mode} current={current} />
      <RevealObserver />
    </div>
  );
}

/** The shared subpage header: eyebrow, H1 (with an italic coral clause), lede. */
export function PageHeader({
  eyebrow,
  title,
  lede,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  lede?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="th-header">
      <div className="th-eyebrow">{eyebrow}</div>
      <h1 className="th-h1">{title}</h1>
      {lede ? <p className="th-lede">{lede}</p> : null}
      {children}
    </section>
  );
}

/** The closing call to action most subpages end on. */
export async function PageFinale({ secondary }: { secondary?: { label: string; href: string } }) {
  const cta = gardenCta(await getPricingMode());
  return (
    <section className="th-finale">
      <h2 className="th-h2-lg">Tend the garden of your mind.</h2>
      <div className="th-actions">
        <a href={cta.href} className="th-btn">
          {cta.label}
        </a>
        {secondary ? (
          <a href={secondary.href} className="th-btn-quiet">
            {secondary.label}
          </a>
        ) : null}
      </div>
    </section>
  );
}
