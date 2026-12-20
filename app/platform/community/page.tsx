import { ThinkethShell, PageHeader } from "@/components/platform/ThinkethShell";
import { AskStrip, Ledger } from "@/components/platform/InfoBlocks";
import { platformMetadata } from "@/lib/domain/platform/metadata";

export const metadata = platformMetadata({
  title: "Community",
  description: "Connect with other gardeners — share workflows, templates and published gardens. Coming soon.",
  path: "/community",
});

export default function CommunityPage() {
  return (
    <ThinkethShell current="legal">
      <PageHeader
        eyebrow="Community"
        title={
          <>
            Gardens grow better <span className="th-italic">together.</span>
          </>
        }
        lede="Places to swap workflows, templates and published gardens are on the way."
      />
      <Ledger
        items={[
          { title: "Discussion forum", body: "Ask questions, share setups and trade ideas with other gardeners.", tag: "Soon" },
          { title: "Chat", body: "A real-time space to talk through workflows and get quick help.", tag: "Soon" },
          { title: "Showcase", body: "Browse published gardens for inspiration — and show your own.", tag: "Soon" },
        ]}
      />
      <AskStrip heading="Want to be first in?" line="Write to us and we'll tell you the moment it opens." cta={{ label: "Get in touch", href: "/contact" }} />
    </ThinkethShell>
  );
}
