/**
 * Building blocks for the informational thinketh.is pages the handoff didn't
 * design (privacy, terms, status, help, guides, community). They reuse the
 * handoff's subpage pattern: ruled label/content rows, mono labels, serif body.
 */
import type { ReactNode } from "react";

export interface LegalSection {
  heading: string;
  body: string;
}

export function LegalSections({ effective, sections }: { effective: string; sections: readonly LegalSection[] }) {
  return (
    <div className="th-prose">
      <p className="th-info-effective">Effective {effective}</p>
      {sections.map((s) => (
        <section key={s.heading}>
          <h2>{s.heading}</h2>
          <p>{s.body}</p>
        </section>
      ))}
    </div>
  );
}

export interface LedgerItem {
  title: string;
  body: string;
  /** Right-hand status text, e.g. "Soon" or "Operational". */
  tag?: ReactNode;
}

export function Ledger({ items }: { items: readonly LedgerItem[] }) {
  return (
    <section className="th-section th-info">
      <div className="th-info-list">
        {items.map((item) => (
          <div key={item.title} className="th-info-row" data-reveal>
            <span className="th-info-text">
              <span className="th-info-title">{item.title}</span>
              <span className="th-info-body">{item.body}</span>
            </span>
            {item.tag ? <span className="th-info-tag">{item.tag}</span> : null}
          </div>
        ))}
      </div>
    </section>
  );
}

export function AskStrip({ heading, line, cta }: { heading: string; line: string; cta: { label: string; href: string } }) {
  return (
    <section className="th-section th-info-ask">
      <div className="th-info-ask-inner">
        <div>
          <h2 className="th-info-ask-heading">{heading}</h2>
          <p className="th-info-ask-line">{line}</p>
        </div>
        <a href={cta.href} className="th-btn">
          {cta.label}
        </a>
      </div>
    </section>
  );
}
