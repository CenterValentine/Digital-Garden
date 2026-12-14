import Link from "next/link";
import { ThinkethShell, PageHeader } from "@/components/platform/ThinkethShell";
import { GITHUB_ISSUES_URL, GITHUB_URL } from "@/components/platform/links";
import { BrandIcon } from "@/components/platform/BrandIcon";
import { ICON_GITHUB } from "@/components/platform/brand-icons";
import { platformMetadata } from "@/lib/domain/platform/metadata";
import "./docs.css";

export const metadata = platformMetadata({
  title: "Docs & guides",
  description: "Thinketh is open source. The documentation lives with the code on GitHub: start here, the feature inventory, self-hosting and issues.",
  path: "/docs",
});

const DOC_LINKS = [
  { title: "Start here", line: "The guide to every other document.", href: `${GITHUB_URL}/blob/main/docs/notes-feature/00-START-HERE.md` },
  { title: "Feature inventory", line: "Everything Thinketh does, listed in one place.", href: `${GITHUB_URL}/blob/main/docs/FEATURES.md` },
  { title: "Self-hosting", line: "Run Thinketh on your own server, database and storage.", href: `${GITHUB_URL}/blob/main/docs/DEPLOYMENT.md` },
  { title: "Report an issue", line: "Found a bug or have a request? Open an issue.", href: GITHUB_ISSUES_URL },
];

export default function DocsPage() {
  return (
    <ThinkethShell current="docs">
      <PageHeader
        eyebrow="Docs & guides"
        title={
          <>
            The documentation lives <span className="th-italic">with the code.</span>
          </>
        }
        lede="Thinketh is open source. Until the guides have a home here, everything is on GitHub."
      />
      <section className="th-section th-docs">
        <div className="th-docs-list">
          {DOC_LINKS.map((doc) => (
            <a key={doc.title} href={doc.href} className="th-docs-row">
              <span className="th-docs-text">
                <span className="th-docs-title">{doc.title}</span>
                <span className="th-docs-line">{doc.line}</span>
              </span>
              <span className="th-docs-arrow" aria-hidden="true">
                →
              </span>
            </a>
          ))}
        </div>
        <div className="th-docs-foot">
          <a href={GITHUB_URL} className="th-btn">
            <BrandIcon icon={ICON_GITHUB} size={15} color="#0A0908" />
            View on GitHub
          </a>
          <Link href="/contact" className="th-docs-ask">
            Can&apos;t find something? Write to us →
          </Link>
        </div>
      </section>
    </ThinkethShell>
  );
}
