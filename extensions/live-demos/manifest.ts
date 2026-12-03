import type { ExtensionManifest } from "@/lib/extensions/types";

export const LIVE_DEMOS_EXTENSION_ID = "live-demos";

export const liveDemosExtensionManifest: ExtensionManifest = {
  id: LIVE_DEMOS_EXTENSION_ID,
  label: "Live Demos",
  description:
    "Publish a folder of HTML, code and files as a public, expiring website for client mockups and pitches.",
  iconName: "Globe",
  enabledByDefault: true,
  canDisable: true,
  navItems: [],
  surfaces: ["content-viewer", "right-sidebar", "global-dialog"],
};
