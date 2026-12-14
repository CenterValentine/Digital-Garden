import { ThinkethShell, PageHeader } from "@/components/platform/ThinkethShell";
import { AskStrip, Ledger } from "@/components/platform/InfoBlocks";
import { platformMetadata } from "@/lib/domain/platform/metadata";

export const metadata = platformMetadata({
  title: "Guides",
  description: "Step-by-step walkthroughs for Thinketh — from your first note to your first published garden.",
  path: "/guides",
});

export default function GuidesPage() {
  return (
    <ThinkethShell current="docs">
      <PageHeader
        eyebrow="Guides"
        title={
          <>
            From first note <span className="th-italic">to first harvest.</span>
          </>
        }
        lede="Hands-on walkthroughs, one task at a time. These are in the works; the documentation on GitHub covers everything meanwhile."
      />
      <Ledger
        items={[
          { title: "Plant your first note", body: "Capture an idea, format it and save — the five-minute tour of the editor.", tag: "Soon" },
          { title: "Build a web of links", body: "Use [[wiki-links]] and backlinks to turn loose notes into a connected network.", tag: "Soon" },
          { title: "Set up daily notes", body: "A frictionless home for daily thinking, with periodic notes and summaries.", tag: "Soon" },
          { title: "Turn notes into flashcards", body: "Generate cards from a note and let spaced repetition do the remembering.", tag: "Soon" },
          { title: "Publish to your domain", body: "Connect a custom domain and ship a note as a finished public page.", tag: "Soon" },
          { title: "Bring your own AI keys", body: "Wire up your provider keys and start working over your own notes.", tag: "Soon" },
        ]}
      />
      <AskStrip heading="Need it sooner?" line="The documentation lives with the code." cta={{ label: "Docs & guides", href: "/docs" }} />
    </ThinkethShell>
  );
}
