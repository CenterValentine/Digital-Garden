import Link from "next/link";
import { ThinkethShell, PageHeader } from "@/components/platform/ThinkethShell";
import { ModelsCatalog } from "@/components/platform/ModelsCatalog";
import { BrandIcon } from "@/components/platform/BrandIcon";
import { ICON_OLLAMA, PROVIDER_ICONS } from "@/components/platform/brand-icons";
import { loadModelCatalog } from "@/lib/domain/platform/models-catalog";
import { platformMetadata } from "@/lib/domain/platform/metadata";
import "./models.css";

export const metadata = platformMetadata({
  title: "Supported models",
  description: "Thinketh works with every model on the AI gateway — text, image, video, audio and embeddings — plus local models via Ollama or LM Studio.",
  path: "/models",
});

// The gateway list is fetched with a one-day cache (models-catalog.ts).
export const revalidate = 86400;

export default async function ModelsPage() {
  const catalog = await loadModelCatalog();
  const providers = new Set(catalog.models.map((m) => m.id.split("/")[0])).size;
  const iconPaths = Object.fromEntries(Object.entries(PROVIDER_ICONS).map(([k, icon]) => [k, icon.path]));

  return (
    <ThinkethShell current="models">
      <PageHeader
        eyebrow="Supported models"
        title={
          <>
            Any intelligence.
            <br />
            <span className="th-italic">Hundreds of models.</span>
          </>
        }
        lede="Thinketh works with every model on the AI gateway: text, image, video, audio and embeddings. Pick one per task and switch any time. Your garden stays the same."
      >
        <div className="th-models-status">
          <span className="th-models-dot" data-live={catalog.live ? "true" : "false"} aria-hidden="true" />
          <span>
            {catalog.live
              ? `${catalog.models.length} models · ${providers} providers · live from the AI gateway`
              : `A selection of ${catalog.models.length} models · ${providers} providers`}
          </span>
        </div>
      </PageHeader>

      <section className="th-section th-models">
        <div className="th-models-wrap">
          <ModelsCatalog models={catalog.models} iconPaths={iconPaths} />
          <div className="th-models-local">
            <div className="th-models-provider">
              <BrandIcon icon={ICON_OLLAMA} size={18} color="#8a8270" className="th-models-logo" />
              <div className="th-models-pname">On your own machine</div>
            </div>
            <p className="th-models-local-body">
              Run a local model with Ollama or LM Studio and connect it to your garden. Nothing leaves your computer.{" "}
              <Link href="/#connect" className="th-models-local-link">
                How connecting works →
              </Link>
            </p>
          </div>
        </div>
      </section>
    </ThinkethShell>
  );
}
