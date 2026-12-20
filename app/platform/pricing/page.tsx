import Link from "next/link";
import { ThinkethShell, PageHeader } from "@/components/platform/ThinkethShell";
import { PricingTiers } from "@/components/platform/pricing/PricingTiers";
import { WaitlistForm } from "@/components/platform/pricing/WaitlistForm";
import { Faq } from "@/components/platform/pricing/Faq";
import { LIVE_FAQ, WAITLIST_FAQ } from "@/components/platform/pricing/data";
import { CONTACT_EMAIL, GITHUB_URL } from "@/components/platform/links";
import { getPricingMode } from "@/lib/domain/platform/pricing-mode";
import { platformMetadata } from "@/lib/domain/platform/metadata";
import "./pricing.css";

export const metadata = platformMetadata({
  title: "Pricing",
  description: "Plant for free, pay when it grows. Thinketh plans keep your notes yours — and you bring the AI account, so we never mark up your models.",
  path: "/pricing",
});

// The pricing mode is an owner setting; re-read it on every request so a flip
// shows immediately.
export const dynamic = "force-dynamic";

const ENROLL_STEPS = [
  { n: "01", title: "Request", line: "Tell us a little about what you'd grow." },
  { n: "02", title: "Invitation", line: "We open places in small groups and send a sign-up link by email." },
  { n: "03", title: "Plant", line: "Create your garden, connect your AI and bring in your notes." },
];

const AI_COSTS = [
  { label: "Bring a key", line: "Connect Claude, GPT, Gemini or a local model. Usage is billed by that provider, directly to you." },
  { label: "See every run", line: "Each run shows the model it used and what it cost, so nothing surprises you at the end of the month." },
  { label: "Set a ceiling", line: "Cap spend per charter or per month. Runs pause and wait for you when they reach it." },
];

export default async function PricingPage() {
  const mode = await getPricingMode();
  const live = mode === "live";

  return (
    <ThinkethShell current="pricing" pricingMode={mode}>
      {live ? (
        <>
          <PageHeader
            eyebrow="Pricing"
            title={
              <>
                Plant for free. <span className="th-italic">Pay when it grows.</span>
              </>
            }
            lede="Every plan keeps your notes yours. You bring the AI account; we never mark up what your models cost."
          />
          <PricingTiers />
        </>
      ) : (
        <>
          <PageHeader
            eyebrow="Early access"
            title={
              <>
                The garden opens <span className="th-italic">a few plots at a time.</span>
              </>
            }
            lede="Plans aren't open yet. Request a place and we'll send an invitation when yours is ready. Every plan will keep your notes yours."
          />
          <section id="enroll" className="th-section th-enroll">
            <div className="th-enroll-grid">
              <div className="th-wait-card">
                <WaitlistForm />
              </div>
              <div className="th-enroll-how">
                <div className="th-eyebrow th-enroll-how-head">How enrollment works</div>
                <div className="th-enroll-steps">
                  {ENROLL_STEPS.map((s) => (
                    <div key={s.n} className="th-enroll-step">
                      <span className="th-enroll-n">{s.n}</span>
                      <div>
                        <div className="th-enroll-title">{s.title}</div>
                        <div className="th-enroll-line">{s.line}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        </>
      )}

      <div className="th-selfhost-wrap">
        <div className="th-selfhost">
          <div className="th-selfhost-text">
            <span className="th-selfhost-label">Run it yourself</span>
            <span className="th-selfhost-line">Open source and free on your own server. Every feature, no account needed.</span>
          </div>
          <a href={GITHUB_URL} className="th-selfhost-link">
            Read the code →
          </a>
        </div>
      </div>

      <section className="th-section th-costs">
        <div className="th-costs-grid">
          <div>
            <div className="th-eyebrow th-costs-head">About AI costs</div>
            <h2 className="th-costs-title">
              Your models, <span className="th-italic">your bill.</span>
            </h2>
          </div>
          <div className="th-costs-rows">
            {AI_COSTS.map((c) => (
              <div key={c.label} className="th-costs-row">
                <span className="th-costs-label">{c.label}</span>
                <span className="th-costs-line">{c.line}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="th-section th-faq">
        <div className="th-faq-wrap">
          <div className="th-eyebrow th-faq-head">Questions</div>
          {/* key: a mode flip remounts the accordion with its own first answer open. */}
          <Faq key={mode} items={live ? LIVE_FAQ : WAITLIST_FAQ} />
          <div className="th-faq-foot">
            <span>Something we didn&apos;t answer?</span>
            <Link href="/contact">Write to {CONTACT_EMAIL} →</Link>
          </div>
          {live ? <p className="th-faq-preview">Prices shown are a preview and may change before launch.</p> : null}
        </div>
      </section>
    </ThinkethShell>
  );
}
