"use client";

/**
 * The look of one workspace row, shared by the two menus that list workspaces:
 * the click dropdown (WorkspaceSelector) and the drag-and-drop panel
 * (shell/WorkspaceDropTarget). They differ in what a row DOES (pointer and
 * keyboard vs dragover/drop, so they cannot be the same component) and must not
 * differ in how it LOOKS (owner, 2026-12-18): icon, name, open-tab count, the
 * view marker, the active highlight, the surface and the heading all come from here.
 */

import { createElement } from "react";
import * as LucideIcons from "lucide-react";
import { Briefcase, Eye } from "lucide-react";
import type { ContentWorkspaceResponse } from "@/extensions/workplaces/server/types";

/** The menu surface, on top of the base shape (`rounded-md border p-1`). */
export const MENU_SURFACE_CLASS =
  "border-white/10 bg-white/95 text-gray-900 shadow-lg backdrop-blur-sm dark:bg-gray-900/95 dark:text-gray-100";

export const MENU_HEADING_CLASS =
  "px-1.5 pb-0.5 pt-1 text-[9px] font-semibold uppercase leading-none tracking-[0.18em] text-gray-500";

export const TAB_COUNT_CHIP_CLASS =
  "shrink-0 rounded-full px-1 text-[9px] leading-[1.4] tabular-nums";

/**
 * How many distinct tabs a workspace holds.
 *
 * Unions the legacy pane snapshot with membership (R1 truth): surfaces that
 * don't write the blob — the extension panel — land only in membership, while
 * a workspace last saved by an older client may have only the blob. Counting
 * either alone under-reports depending on which surface touched it last.
 *
 * De-duped by id, since a tab open in two panes is one piece of content.
 */
export function getWorkspaceTabCount(workspace: ContentWorkspaceResponse): number {
  const ids = new Set<string>();
  for (const pane of Object.values(workspace.paneState.paneTabContentIds)) {
    for (const id of pane?.contentIds ?? []) ids.add(id);
  }
  for (const id of workspace.membershipContentIds ?? []) ids.add(id);
  return ids.size;
}

export function getWorkspaceDisplayName(workspace: ContentWorkspaceResponse | null) {
  return workspace?.name?.trim() || "";
}

export function isWorkspaceNamePending(workspace: ContentWorkspaceResponse | null) {
  const name = workspace?.name?.trim() ?? "";
  return name.length === 0 || name === "Untitled Workspace";
}

export function getWorkspaceIconValue(workspace: ContentWorkspaceResponse | null) {
  const icon = workspace?.settings.workspaceIcon;
  return typeof icon === "string" && icon.trim() ? icon.trim() : null;
}

export function renderWorkspaceIcon(iconValue: string | null, className = "h-4 w-4") {
  if (iconValue?.startsWith("emoji:")) {
    return (
      <span className={`inline-flex items-center justify-center ${className}`}>
        {iconValue.replace("emoji:", "")}
      </span>
    );
  }

  if (iconValue?.startsWith("lucide:")) {
    const iconName = iconValue.replace("lucide:", "");
    const Icon = (LucideIcons as unknown as Record<string, unknown>)[iconName];
    if (Icon) {
      return createElement(Icon as never, { className });
    }
  }

  return createElement(Briefcase, { className, "aria-hidden": true });
}

export function renderWorkspaceName(
  workspace: ContentWorkspaceResponse | null,
  className: string,
) {
  if (!workspace || isWorkspaceNamePending(workspace)) {
    return (
      <span
        className={`inline-block h-[0.9em] rounded-full bg-black/10 animate-pulse dark:bg-white/10 ${className}`}
      />
    );
  }

  return (
    <span className={className}>{getWorkspaceDisplayName(workspace)}</span>
  );
}

/**
 * A row's tone: the view marker (a gold left rule) and the active highlight.
 * Interaction states (focus, hover) stay with whoever owns the interaction.
 */
export function workspaceRowToneClass(isView: boolean, isActive: boolean): string {
  const view = isView
    ? `border-l-2 pl-1 ${isActive ? "border-gold-dark" : "border-gold-primary/35"}`
    : "pl-1.5";
  const active = isActive
    ? "bg-gold-dark/50 text-gray-900 shadow-[inset_0_0_0_1px_rgba(184,150,90,0.55)] dark:text-white"
    : "";
  return `${view} ${active}`;
}

/** The open-tab count: nothing for an empty workspace ("0" is noise). */
export function TabCountChip({
  count,
  isActive,
  title,
}: {
  count: number;
  isActive: boolean;
  title?: string;
}) {
  if (count === 0) return null;
  return (
    <span
      title={title ?? `${count} open ${count === 1 ? "tab" : "tabs"}`}
      className={`${TAB_COUNT_CHIP_CLASS} ${
        isActive
          ? "bg-black/10 text-gray-800 dark:bg-white/20 dark:text-white"
          : "bg-black/[0.06] text-gray-500 dark:bg-white/10 dark:text-gray-400"
      }`}
    >
      {count}
    </span>
  );
}

/** Marks a workspace that scopes the tree to a folder (a view). */
export function ViewEye({ isActive }: { isActive: boolean }) {
  return (
    <Eye
      className={`h-3 w-3 shrink-0 ${
        isActive ? "text-gray-800 dark:text-white" : "text-gold-primary/70"
      }`}
    />
  );
}

/** Icon · name · count · view marker: everything a row shows that is not a control. */
export function WorkspaceRowFace({
  workspace,
  count,
  isActive,
  iconClass = "h-4 w-4",
}: {
  workspace: ContentWorkspaceResponse;
  count: number;
  isActive: boolean;
  iconClass?: string;
}) {
  return (
    <>
      <span className={`inline-flex ${iconClass} shrink-0 items-center justify-center`}>
        {renderWorkspaceIcon(getWorkspaceIconValue(workspace), iconClass)}
      </span>
      {renderWorkspaceName(workspace, "min-w-0 flex-1 truncate")}
      <TabCountChip count={count} isActive={isActive} />
      {workspace.isView ? <ViewEye isActive={isActive} /> : null}
    </>
  );
}
