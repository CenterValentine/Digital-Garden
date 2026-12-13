import { toast } from "sonner";
import type { ExtensionContentViewerProps, ExtensionCreateMenuItem, ExtensionRuntime } from "@/lib/extensions/types";
import { CODE_SUBMENU_ID } from "@/lib/extensions/menu-slots";
import { resolveServerCreateParent } from "@/lib/domain/content/create-target";
import { syncTreeQuietly, withOptimisticTreeRow } from "@/lib/features/content/tree-optimistic";
import { useContentStore } from "@/state/content-store";
import { EnvEditor } from "./components/EnvEditor";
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
  {
    id: "live-demos-new-env",
    label: "Environment (.env)",
    iconName: "KeyRound",
    title: "Keys and signing secrets for a Live Demo's actions — values never leave the server",
    parentMenuId: CODE_SUBMENU_ID,
    onSelect: ({ parentId }) => void createEnvItem(parentId),
  },
];

/** `.env` is created EMPTY through the generic create route; values go in through its editor only. */
async function createEnvItem(parentId: string | null): Promise<void> {
  const serverParent = resolveServerCreateParent(parentId);
  try {
    const created = await withOptimisticTreeRow(
      { title: ".env", contentType: "env", parentId: serverParent },
      async () => {
        const response = await fetch("/api/content/content", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: ".env", parentId: serverParent, contentType: "env" }),
        });
        const body = (await response.json().catch(() => ({}))) as { success?: boolean; data?: { id: string }; error?: { message?: string } };
        if (!response.ok || !body.success || !body.data) throw new Error(body.error?.message ?? "Couldn't create the .env.");
        return body.data;
      },
      (data) => data.id,
    );
    syncTreeQuietly();
    useContentStore.getState().setSelectedContentId(created.id, { title: ".env", contentType: "env" });
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Couldn't create the .env.");
  }
}

/** One viewer slot, two content types this extension owns. */
function LiveDemosContentViewer(props: ExtensionContentViewerProps) {
  return props.contentType === "env" ? <EnvEditor {...props} /> : <LiveDemoViewer {...props} />;
}

export const liveDemosExtensionRuntime: ExtensionRuntime = {
  id: LIVE_DEMOS_EXTENSION_ID,
  contentViewer: LiveDemosContentViewer,
  matchesContentViewer: ({ contentType }) => contentType === "demo" || contentType === "env",
  contentSidebarPanel: {
    label: "Live Demo",
    svgPath: GLOBE_SVG_PATH,
    component: LiveDemoSidebarPanel,
  },
  createMenuItems: liveDemoMenu,
  globalDialogs: [NewLiveDemoDialog],
  settingsDialog: LiveDemosSettingsPage,
};
