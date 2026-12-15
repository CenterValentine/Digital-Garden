/**
 * thinketh.is marketing pages. Reached ONLY through the proxy's platform-apex
 * rewrite (lib/domain/platform/routes.ts): `thinketh.is/about` → `/platform/about`.
 * The proxy 404s direct `/platform/*` requests on every host, and this gate is
 * the second lock for anything that slips past it.
 */
import type { ReactNode } from "react";
import { assertPlatformHost } from "@/lib/domain/tenancy";

export default async function PlatformLayout({ children }: { children: ReactNode }) {
  await assertPlatformHost();
  return children;
}
