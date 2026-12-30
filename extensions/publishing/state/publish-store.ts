"use client";

import { create } from "zustand";
import type { PublishState, ValidationStatus } from "@/lib/database/generated/prisma";

export interface PublishItemSummary {
  id: string;
  contentNodeId: string;
  pathId: string;
  slug: string;
  payloadType: string;
  publicTitle: string | null;
  publicTags: string[];
  /** What readers see under an article's title. Articles only. */
  introduction: string | null;
  state: PublishState;
  validationStatus: ValidationStatus;
  validationIssues: unknown[];
  firstPublishedAt: string | null;
  lastPublishedAt: string | null;
  scheduledFor: string | null;
  workingRevisionId: string | null;
  publishedRevisionId: string | null;
  hasPendingChanges: boolean;
  path: { id: string; slug: string; title: string } | null;
  // Tenant this item belongs to. Null for pre-Epoch-18 rows that haven't
  // been backfilled (shouldn't happen in practice; defensive type).
  tenant: { id: string; slug: string; displayName: string } | null;
  /** Its public address. Null when its section is on another site, so no URL reaches it. */
  publicUrl: string | null;
}

interface PublishState_ {
  // Currently active PublicItem being viewed/edited in the publish sidebar
  activePublicItemId: string | null;
  setActivePublicItemId: (id: string | null) => void;

  // Items linked to the currently selected ContentNode
  linkedItems: PublishItemSummary[];
  setLinkedItems: (items: PublishItemSummary[]) => void;
  /** Bumped when a note is published from outside its Publish view, which then reloads. */
  linkedVersion: number;
  touchLinkedItems: () => void;

  // Loading states
  isLoadingLinkedItems: boolean;
  setIsLoadingLinkedItems: (v: boolean) => void;

  // Pre-publish dialog
  prePublishDialogOpen: boolean;
  openPrePublishDialog: (publicItemId: string) => void;
  closePrePublishDialog: () => void;
  pendingPublishItemId: string | null;
}

export const usePublishStore = create<PublishState_>((set) => ({
  activePublicItemId: null,
  setActivePublicItemId: (id) => set({ activePublicItemId: id }),

  linkedItems: [],
  setLinkedItems: (items) => set({ linkedItems: items }),
  linkedVersion: 0,
  touchLinkedItems: () => set((s) => ({ linkedVersion: s.linkedVersion + 1 })),

  isLoadingLinkedItems: false,
  setIsLoadingLinkedItems: (v) => set({ isLoadingLinkedItems: v }),

  prePublishDialogOpen: false,
  pendingPublishItemId: null,
  openPrePublishDialog: (id) =>
    set({ prePublishDialogOpen: true, pendingPublishItemId: id }),
  closePrePublishDialog: () =>
    set({ prePublishDialogOpen: false, pendingPublishItemId: null }),
}));
