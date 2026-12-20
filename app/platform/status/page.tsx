import { ThinkethShell, PageHeader } from "@/components/platform/ThinkethShell";
import { Ledger } from "@/components/platform/InfoBlocks";
import { platformMetadata } from "@/lib/domain/platform/metadata";

export const metadata = platformMetadata({
  title: "Status",
  description: "Operational status of Thinketh services.",
  path: "/status",
});

const SERVICES = [
  { title: "App & editor", body: "Workspace, editing and sync" },
  { title: "Publishing", body: "Public pages and custom domains" },
  { title: "Live collaboration", body: "Co-editing and presence" },
  { title: "AI", body: "Chat, generation and transcription" },
  { title: "Storage & uploads", body: "File storage and downloads" },
];

export default function StatusPage() {
  return (
    <ThinkethShell current="legal">
      <PageHeader
        eyebrow="Status"
        title={
          <>
            All systems <span className="th-italic">growing.</span>
          </>
        }
        lede="A placeholder board until live health monitoring arrives. If something looks wrong, write to contact@thinketh.is."
      />
      <Ledger
        items={SERVICES.map((s) => ({
          ...s,
          tag: (
            <>
              <span className="th-info-dot" aria-hidden="true" />
              Operational
            </>
          ),
        }))}
      />
    </ThinkethShell>
  );
}
