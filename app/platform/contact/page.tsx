import { ThinkethShell } from "@/components/platform/ThinkethShell";
import { ContactForm } from "@/components/platform/ContactForm";
import { CONTACT_EMAIL, GITHUB_ISSUES_URL } from "@/components/platform/links";
import { contactTopic } from "@/lib/domain/platform/forms";
import { platformMetadata } from "@/lib/domain/platform/metadata";
import "./contact.css";

export const metadata = platformMetadata({
  title: "Contact",
  description: "Write to Thinketh — support, feedback, teams and pricing, press. One inbox, and a person reads it.",
  path: "/contact",
});

export default async function ContactPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = (await searchParams).topic;
  const topic = contactTopic(typeof raw === "string" ? raw : null).id;

  return (
    <ThinkethShell current="contact">
      <section className="th-contact">
        <div className="th-contact-grid">
          <div>
            <div className="th-eyebrow">Contact</div>
            <h1 className="th-h1 th-contact-title">
              Write to us. <span className="th-italic">A person reads it.</span>
            </h1>
            <p className="th-lede th-contact-lede">
              Questions, feedback, a team that wants in, or a garden that isn&apos;t growing right. Use the form or write
              directly.
            </p>
            <div className="th-contact-side">
              <a href={`mailto:${CONTACT_EMAIL}`} className="th-contact-email">
                <div className="th-contact-email-kicker">Email</div>
                <div className="th-contact-email-line">Support, feedback, teams and pricing, press. One inbox for all of it.</div>
                <div className="th-contact-email-address">{CONTACT_EMAIL}</div>
              </a>
              <a href={GITHUB_ISSUES_URL} className="th-contact-issue">
                <span>Found a bug in the code? Open an issue</span>
                <span aria-hidden="true">→</span>
              </a>
            </div>
          </div>
          <ContactForm initialTopic={topic} />
        </div>
      </section>
    </ThinkethShell>
  );
}
