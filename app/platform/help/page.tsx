import { ThinkethShell, PageHeader } from "@/components/platform/ThinkethShell";
import { AskStrip, Ledger } from "@/components/platform/InfoBlocks";
import { platformMetadata } from "@/lib/domain/platform/metadata";

export const metadata = platformMetadata({
  title: "Help",
  description: "Answers to common Thinketh questions — accounts, the editor, publishing and your data.",
  path: "/help",
});

export default function HelpPage() {
  return (
    <ThinkethShell current="legal">
      <PageHeader
        eyebrow="Help"
        title={
          <>
            Answers, <span className="th-italic">as they grow.</span>
          </>
        }
        lede="We're still stocking the shelves. For now, write to us and a person will help directly."
      />
      <Ledger
        items={[
          { title: "Account & billing", body: "Signing in, managing your account, and questions about plans.", tag: "Soon" },
          { title: "Editor & notes", body: "Writing, formatting, linking and organizing your content.", tag: "Soon" },
          { title: "Publishing & domains", body: "Going public, connecting domains and troubleshooting your site.", tag: "Soon" },
          { title: "Data & privacy", body: "Storage, export, bring-your-own-keys, and how your data is handled.", tag: "Soon" },
        ]}
      />
      <AskStrip heading="Still stuck?" line="Can't find what you need? A person reads every message." cta={{ label: "Write to us", href: "/contact?topic=support" }} />
    </ThinkethShell>
  );
}
