import { ThinkethShell, PageHeader } from "@/components/platform/ThinkethShell";
import { LegalSections } from "@/components/platform/InfoBlocks";
import { platformMetadata } from "@/lib/domain/platform/metadata";

export const metadata = platformMetadata({
  title: "Privacy",
  description: "How Thinketh collects, uses and protects your information.",
  path: "/privacy",
});

export default function PrivacyPage() {
  return (
    <ThinkethShell current="legal">
      <PageHeader
        eyebrow="Privacy"
        title={
          <>
            Your notes are yours. <span className="th-italic">Here is what we handle.</span>
          </>
        }
      />
      <LegalSections
        effective="— (draft pending legal review)"
        sections={[
          { heading: "Overview", body: "Thinketh is built around the idea that your notes are yours. This page explains, in plain terms, what information we handle and why. This is placeholder copy pending legal review." },
          { heading: "What we collect", body: "Account details you provide (such as your email), the content you create, and basic usage data needed to run and improve the service." },
          { heading: "How we use your information", body: "To operate your account, sync and publish your content, provide support, and keep the service secure. We do not sell your personal information." },
          { heading: "Your data is yours", body: "You can export your content at any time, and you may connect your own cloud storage and your own AI provider keys — keeping your files and AI usage under your control." },
          { heading: "Cookies & local storage", body: "We use essential cookies and browser storage to keep you signed in and remember preferences like your theme. Details will be itemized here." },
          { heading: "Changes to this policy", body: "We'll update this page as the service evolves and note the effective date above when we do." },
          { heading: "Contact", body: "Questions about privacy? Write to contact@thinketh.is and a person will reply." },
        ]}
      />
    </ThinkethShell>
  );
}
