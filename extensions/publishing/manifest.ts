import type { ExtensionManifest } from "@/lib/extensions/types";

export const PUBLISHING_EXTENSION_ID = "publishing";
export const PUBLISHING_VIEW_ID = "publishing-view";

export const publishingExtensionManifest: ExtensionManifest = {
  id: PUBLISHING_EXTENSION_ID,
  label: "Publishing",
  // Site map (lucide Network): one box above two.
  rightSidebarSvgPath: "M9 3h6v5H9z M3 16h6v5H3z M15 16h6v5h-6z M12 8v4 M6 16v-4h12v4",
  description: "Publish notes publicly as blog posts, projects, and portfolio pages.",
  iconName: "Globe",
  enabledByDefault: true,
  canDisable: true,
  navItems: [
    {
      type: "view",
      view: PUBLISHING_VIEW_ID,
      label: "Publishing",
      title: "Publishing",
      iconName: "Globe",
      order: 80,
    },
  ],
  surfaces: ["left-sidebar", "right-sidebar", "shell"],
  settings: {
    path: "/settings/extensions/publishing",
    label: "Publishing",
    title: "Publishing",
    description: "Publishing destinations are managed in Sites & Domains.",
    order: 50,
  },
};
