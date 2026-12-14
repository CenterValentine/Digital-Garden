/**
 * Synthetic orchard-page fixture route.
 *
 * `/hobby/orchard` only renders for the "david" personal tenant, which a local
 * Docker database never resolves (see ../personal-home/page.tsx), so this
 * mounts the same OrchardPage directly for local preview and screenshots. The
 * page is static data, so there's no database access either way.
 *
 * Gated to non-production environments. To exercise on a Vercel preview,
 * set `PLAYWRIGHT_FIXTURES_ENABLED=1` in the preview's env.
 */

import { notFound } from "next/navigation";
import { OrchardPage } from "@/components/personal/OrchardPage";

const FIXTURES_ENABLED =
  process.env.NODE_ENV !== "production" ||
  process.env.PLAYWRIGHT_FIXTURES_ENABLED === "1";

export const dynamic = "force-dynamic";

export default function PersonalOrchardFixturePage() {
  if (!FIXTURES_ENABLED) notFound();
  return <OrchardPage />;
}
