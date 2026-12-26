"use client";

import type { LinkAnchorLister, LinkAnchorSuggester, LinkTargetCreator } from "@/lib/domain/content/link-anchor";
import { createElement, useMemo } from "react";
import type { ComponentType, ReactNode } from "react";
import type { Extensions } from "@tiptap/core";
import type { SlashCommand } from "@/lib/domain/editor/commands/slash-commands";
import {
  getAllExtensionManifests,
  getAllExtensionRuntimes,
  type ExtensionManifest,
  type ExtensionRuntime,
  type ExtensionSettingsEntry,
} from "@/lib/extensions";
import { useExtensionActivationStore } from "@/state/extension-activation-store";
import { useContentSidebarClaims } from "./content-sidebar";
import type {
  ExtensionActionNavItem,
  ExtensionAiContext,
  ExtensionContentSidebarPanel,
  ExtensionContentViewerMatch,
  ExtensionCreateMenuItem,
  ExtensionContentViewerProps,
  ExtensionNavItem,
  ExtensionHeaderNavActionProps,
  ExtensionShellNavigationProps,
  ExtensionShellTabMenuSectionProps,
  TabMenuCapabilities,
} from "./types";
import type { NotificationKindRenderer } from "@/lib/features/notifications/kind-renderer-types";

function isClientExtensionEnabled(
  extensionId: string,
  manifests: ExtensionManifest[],
  overrides: Record<string, boolean>
) {
  const manifest = manifests.find((candidate) => candidate.id === extensionId);
  return overrides[extensionId] ?? manifest?.enabledByDefault ?? false;
}

function getClientEnabledExtensionRuntimes(): ExtensionRuntime[] {
  const manifests = getAllExtensionManifests();
  const overrides = useExtensionActivationStore.getState().overrides;
  return getAllExtensionRuntimes().filter((runtime) =>
    isClientExtensionEnabled(runtime.id, manifests, overrides)
  );
}

function useEnabledExtensionRuntimes(): ExtensionRuntime[] {
  const runtimes = useMemo(() => getAllExtensionRuntimes(), []);
  const manifests = useMemo(() => getAllExtensionManifests(), []);
  const overrides = useExtensionActivationStore((state) => state.overrides);
  return useMemo(
    () =>
      runtimes.filter((runtime) =>
        isClientExtensionEnabled(runtime.id, manifests, overrides)
      ),
    [manifests, overrides, runtimes]
  );
}

export function useAllExtensionManifests(): ExtensionManifest[] {
  return useMemo(() => getAllExtensionManifests(), []);
}

export function useIsExtensionEnabled(extensionId: string): boolean {
  return useExtensionActivationStore((state) => state.isExtensionEnabled(extensionId));
}

export function useSetExtensionEnabled() {
  return useExtensionActivationStore((state) => state.setExtensionEnabled);
}

export function useEnabledExtensionManifests(): ExtensionManifest[] {
  const manifests = useAllExtensionManifests();
  const overrides = useExtensionActivationStore((state) => state.overrides);
  return useMemo(
    () =>
      manifests.filter(
        (manifest) => overrides[manifest.id] ?? manifest.enabledByDefault
      ),
    [manifests, overrides]
  );
}

export function useExtensionNavItems(): ExtensionNavItem[] {
  const manifests = useEnabledExtensionManifests();
  return useMemo(
    () =>
      manifests
        .flatMap((extension) => extension.navItems)
        .sort((a, b) => a.order - b.order),
    [manifests]
  );
}

export function useExtensionHeaderNavItems(): Array<{
  item: ExtensionNavItem;
  ActionComponent?: ComponentType<ExtensionHeaderNavActionProps>;
}> {
  const manifests = useEnabledExtensionManifests();
  const runtimes = useEnabledExtensionRuntimes();

  return useMemo(
    () =>
      manifests
        .flatMap((extension) => {
          const runtime = runtimes.find((candidate) => candidate.id === extension.id);
          return extension.navItems.map((item) => ({
            item,
            ActionComponent:
              item.type === "action"
                ? runtime?.headerNavActions?.[(item as ExtensionActionNavItem).id]
                : undefined,
          }));
        })
        .sort((a, b) => a.item.order - b.item.order),
    [manifests, runtimes]
  );
}

export function useExtensionSettingsEntries(): Array<
  ExtensionSettingsEntry & { extensionId: string; iconName: string }
> {
  const manifests = useEnabledExtensionManifests();
  return useMemo(
    () =>
      manifests
        .filter(
          (
            manifest
          ): manifest is ExtensionManifest & { settings: ExtensionSettingsEntry } =>
            Boolean(manifest.settings)
        )
        .map((manifest) => ({
          ...manifest.settings,
          extensionId: manifest.id,
          iconName: manifest.iconName,
        }))
        .sort((a, b) => a.order - b.order),
    [manifests]
  );
}

export function useExtensionLeftSidebarPanel(
  view: string
): ComponentType | undefined {
  const manifests = useEnabledExtensionManifests();
  const runtimes = useEnabledExtensionRuntimes();
  const extensionId = manifests.find((manifest) =>
    manifest.navItems.some((item) => item.type !== "action" && item.view === view)
  )?.id;
  return runtimes.find((runtime) => runtime.id === extensionId)?.leftSidebarPanel;
}

export function useExtensionMainWorkspace(
  view: string
): ComponentType | undefined {
  const manifests = useEnabledExtensionManifests();
  const runtimes = useEnabledExtensionRuntimes();
  const extensionId = manifests.find((manifest) =>
    manifest.navItems.some((item) => item.type !== "action" && item.view === view)
  )?.id;
  return runtimes.find((runtime) => runtime.id === extensionId)?.mainWorkspace;
}

export function useExtensionContentViewer(
  input: ExtensionContentViewerMatch
): ComponentType<ExtensionContentViewerProps> | undefined {
  const runtimes = useEnabledExtensionRuntimes();
  return useMemo(
    () =>
      runtimes.find(
        (runtime) =>
          runtime.contentViewer &&
          runtime.matchesContentViewer?.(input)
      )?.contentViewer,
    [input, runtimes]
  );
}

/**
 * "+" menu contributions from enabled extensions. Non-hook (reads the
 * activation store snapshot) so the plain menu builders can call it.
 */
export function getExtensionCreateMenuItems(): ExtensionCreateMenuItem[] {
  return getClientEnabledExtensionRuntimes().flatMap((runtime) => {
    const items = runtime.createMenuItems;
    return typeof items === "function" ? items() : items ?? [];
  });
}

/**
 * The link menu's anchor lister: asks every enabled extension that lists
 * anchors (lib/domain/content/link-anchor.ts), first answer wins.
 */
export const listExtensionLinkAnchors: LinkAnchorLister = async (target, query) => {
  for (const runtime of getClientEnabledExtensionRuntimes()) {
    const items = await runtime.linkAnchors?.(target, query);
    if (items) return items;
  }
  return null;
};

/**
 * The link menu's direct anchors (`[[Alma 32:21`): every enabled extension's
 * suggestions, concatenated.
 */
export const suggestExtensionLinkAnchors: LinkAnchorSuggester = async (query) => {
  const results = await Promise.all(
    getClientEnabledExtensionRuntimes().map((runtime) =>
      runtime.linkAnchorSuggestions?.(query).catch(() => null) ?? Promise.resolve(null)
    )
  );
  return results.flatMap((items) => items ?? []);
};

/** Link targets every enabled extension can create from the typed text (`[[10.1371/…`). */
export const suggestExtensionLinkTargets: LinkTargetCreator = async (query) => {
  const results = await Promise.all(
    getClientEnabledExtensionRuntimes().map((runtime) =>
      runtime.linkTargetCreators?.(query).catch(() => null) ?? Promise.resolve(null)
    )
  );
  return results.flatMap((items) => items ?? []);
};

/**
 * Resolve a synthetic content id (e.g. `reader:library`) to the content type
 * its owning enabled extension declared. Null for ordinary ContentNode ids.
 */
export function resolveExtensionVirtualContentType(
  contentId: string
): string | null {
  for (const runtime of getClientEnabledExtensionRuntimes()) {
    const match = runtime.virtualContent?.find((entry) =>
      contentId.startsWith(entry.prefix)
    );
    if (match) return match.contentType;
  }
  return null;
}

/** What the owning enabled extension says the AI should know is open for `contentId`. */
export function resolveExtensionAiContext(contentId: string): ExtensionAiContext | null {
  for (const runtime of getClientEnabledExtensionRuntimes()) {
    try {
      const answer = runtime.aiContext?.(contentId);
      if (answer?.summary.trim()) return answer;
    } catch {
      // A context hint is a nicety: never let it break a send.
    }
  }
  return null;
}

/** A virtual tab's title from the extension that owns its prefix (null = not virtual / no answer). */
export function resolveExtensionVirtualTitle(contentId: string): string | null {
  for (const runtime of getClientEnabledExtensionRuntimes()) {
    const match = runtime.virtualContent?.find((entry) => contentId.startsWith(entry.prefix));
    if (match) return match.title?.(contentId) ?? null;
  }
  return null;
}

const ALL_TAB_MENU_CAPABILITIES: TabMenuCapabilities = { copyLink: true, move: true, duplicate: true };
const NO_TAB_MENU_CAPABILITIES: TabMenuCapabilities = { copyLink: false, move: false, duplicate: false };

/**
 * What a tab's context menu may offer for `contentId`: the owning enabled
 * extension's answer, else everything for real content and nothing for an
 * unclaimed virtual tab (it has no ContentNode — a copied link, a move or a
 * duplicate would be a no-op).
 */
export function resolveTabMenuCapabilities(contentId: string): TabMenuCapabilities {
  for (const runtime of getClientEnabledExtensionRuntimes()) {
    const answer = runtime.tabMenuCapabilities?.(contentId);
    if (answer) return answer;
  }
  return resolveExtensionVirtualContentType(contentId) ? NO_TAB_MENU_CAPABILITIES : ALL_TAB_MENU_CAPABILITIES;
}

/**
 * The content-driven sidebar panel claimed for `contentId` (see
 * lib/extensions/content-sidebar.ts), when its extension is enabled.
 */
export function useClaimedContentSidebarPanel(
  contentId: string | null
): ExtensionContentSidebarPanel | null {
  const extensionId = useContentSidebarClaims((state) =>
    contentId ? state.claims[contentId] ?? null : null
  );
  const runtimes = useEnabledExtensionRuntimes();
  if (!extensionId) return null;
  return runtimes.find((runtime) => runtime.id === extensionId)?.contentSidebarPanel ?? null;
}

export function useExtensionRightSidebarPanel(
  view: string
): ComponentType | undefined {
  const manifests = useEnabledExtensionManifests();
  const runtimes = useEnabledExtensionRuntimes();
  const extensionId = manifests.find((manifest) =>
    manifest.navItems.some((item) => item.type !== "action" && item.view === view)
  )?.id;
  return runtimes.find((runtime) => runtime.id === extensionId)?.rightSidebarPanel;
}

export function useExtensionGlobalDialogs(): ComponentType[] {
  return useEnabledExtensionRuntimes().flatMap(
    (runtime) => runtime.globalDialogs ?? []
  );
}

export function useExtensionSettingsDialog(
  extensionId: string
): ComponentType | undefined {
  return useEnabledExtensionRuntimes().find(
    (runtime) => runtime.id === extensionId
  )?.settingsDialog;
}

export function useRenderExtensionSettingsDialog(
  extensionId: string
): ReactNode {
  const SettingsDialog = useExtensionSettingsDialog(extensionId);
  return SettingsDialog ? createElement(SettingsDialog) : null;
}

export function useExtensionSlashCommands(): SlashCommand[] {
  return useEnabledExtensionRuntimes().flatMap(
    (runtime) => runtime.getSlashCommands?.() ?? []
  );
}

export function getExtensionSlashCommands(): SlashCommand[] {
  return getClientEnabledExtensionRuntimes().flatMap(
    (runtime) => runtime.getSlashCommands?.() ?? []
  );
}

export function useExtensionClientEditorExtensions(): Extensions {
  return useEnabledExtensionRuntimes().flatMap(
    (runtime) => runtime.editorClientExtensions ?? []
  );
}

export function useExtensionNotificationKindRenderers(): Record<
  string,
  NotificationKindRenderer
> {
  const runtimes = useEnabledExtensionRuntimes();
  return useMemo(() => {
    const merged: Record<string, NotificationKindRenderer> = {};
    for (const runtime of runtimes) {
      Object.assign(merged, runtime.notificationKindRenderers ?? {});
    }
    return merged;
  }, [runtimes]);
}

export function getExtensionClientEditorExtensions(): Extensions {
  return getClientEnabledExtensionRuntimes().flatMap(
    (runtime) => runtime.editorClientExtensions ?? []
  );
}

export function useExtensionShellNavigationControls(): Array<
  ComponentType<ExtensionShellNavigationProps>
> {
  return useEnabledExtensionRuntimes().flatMap(
    (runtime) => runtime.shellNavigationControls ?? []
  );
}

export function useExtensionShellNavigationTrailingControls(): Array<
  ComponentType<ExtensionShellNavigationProps>
> {
  return useEnabledExtensionRuntimes().flatMap(
    (runtime) => runtime.shellNavigationTrailingControls ?? []
  );
}

export function useExtensionShellControllers(): ComponentType[] {
  return useEnabledExtensionRuntimes().flatMap(
    (runtime) => runtime.shellControllers ?? []
  );
}

export function useExtensionShellTabMenuSections(): Array<
  ComponentType<ExtensionShellTabMenuSectionProps>
> {
  return useEnabledExtensionRuntimes().flatMap(
    (runtime) => runtime.shellTabMenuSections ?? []
  );
}
