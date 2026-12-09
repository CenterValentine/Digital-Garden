import type { ExtensionCreateMenuItem, ExtensionRuntime } from "@/lib/extensions/types";
import { CODE_SUBMENU_ID } from "@/lib/extensions/menu-slots";
import { LiveDemoViewer } from "./components/LiveDemoViewer";
import { LiveDemoSidebarPanel } from "./components/LiveDemoSidebarPanel";
import { NewLiveDemoDialog } from "./components/NewLiveDemoDialog";
import LiveDemosSettingsPage from "./settings/LiveDemosSettingsPage";
import { LIVE_DEMOS_EXTENSION_ID } from "./manifest";
import { useLiveDemos } from "./state/live-demos-store";

/** Lucide "globe" (24×24 stroke) for the sidebar tab. */
const GLOBE_SVG_PATH =
  "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm-10-10h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z";

const liveDemoMenu: ExtensionCreateMenuItem[] = [
  {
    id: "live-demos-new",
    label: "Live Demo…",
    iconName: "Globe",
    title: "A website built from garden items, published at its own address",
    parentMenuId: CODE_SUBMENU_ID,
    onSelect: ({ parentId }) => useLiveDemos.getState().openDialog(parentId),
  },
];

export const liveDemosExtensionRuntime: ExtensionRuntime = {
  id: LIVE_DEMOS_EXTENSION_ID,
  contentViewer: LiveDemoViewer,
  matchesContentViewer: ({ contentType }) => contentType === "demo",
  contentSidebarPanel: {
    label: "Live Demo",
    svgPath: GLOBE_SVG_PATH,
    component: LiveDemoSidebarPanel,
  },
  createMenuItems: liveDemoMenu,
  globalDialogs: [NewLiveDemoDialog],
  settingsDialog: LiveDemosSettingsPage,
};
