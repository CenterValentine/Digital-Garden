"use client";

import { useLayoutEffect } from "react";
import { followSiteTheme } from "@/lib/features/theme/site-theme";

/** Keeps a published page on its own light/dark rule after the first paint. */
export function SiteTheme({ storageKey }: { storageKey: string | null }) {
  // Layout effect: on an in-app link the page would otherwise paint once in the
  // app's theme.
  useLayoutEffect(() => followSiteTheme(storageKey), [storageKey]);
  return null;
}
