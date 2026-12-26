/**
 * Files whose colors come ONLY from the active palette.
 *
 * Every file listed here is held to the rules in scripts/validate-migrated-regions.ts:
 * no `dark:` color utilities, no palette-named colors (text-gray-500, bg-white,
 * bg-black/10), no arbitrary hex/rgb, no token text classes (text-foreground),
 * and no hex/rgb in color style properties. Roles replace all of that:
 * text-ink*, surface-*, bg-wash-1/2, and the token fills (bg-primary-fill).
 * Borders, rings and outlines are exempt in round 1.
 *
 * Add a file here in the same commit that migrates it. A region only grows;
 * removing a file needs the owner's say-so, because that is how a theme
 * regresses without anyone noticing.
 */
export const MIGRATED_REGIONS: readonly string[] = [
  "components/content/FileNode.tsx",
  "components/content/IconSelector.tsx",
  "components/content/LeftSidebar.tsx",
  "components/content/LeftSidebarCollapsed.tsx",
  "components/content/LeftSidebarStatusBar.tsx",
  "components/content/PanelQuickAccess.tsx",
  "components/content/RecentsPanel.tsx",
  "components/content/SearchPanel.tsx",
  "components/content/content/LeftSidebarContent.tsx",
  "components/content/content/LeftSidebarExtensions.tsx",
  "components/content/context-menu/ContextMenu.tsx",
  "components/content/context-menu/FolderSearchFlyout.tsx",
  "components/content/context-menu/PaneKeyGrid.tsx",
  "components/content/context-menu/editor-actions.tsx",
  "components/content/context-menu/file-tree-actions.tsx",
  "components/content/file-tree/RootNodeHeader.tsx",
  "components/content/headers/LeftSidebarHeader.tsx",
  "components/content/headers/LeftSidebarHeaderActions.tsx",
];
