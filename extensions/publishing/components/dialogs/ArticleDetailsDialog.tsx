/**
 * Introduction and tags of an article that already exists. With `offer`, it is
 * the question asked before updating a live article that has no introduction
 * while its note now has a description.
 */

"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { updatePublicItem } from "../../lib/client-api";
import type { PublishItemSummary } from "../../state/publish-store";
import { primaryBtn, secondaryBtn } from "../form-styles";
import { ArticleDetailFields } from "./ArticleDetailFields";

interface ArticleDetailsDialogProps {
  item: PublishItemSummary;
  /** The note's description, put forward as the introduction. */
  offer?: string;
  onClose: () => void;
  onSaved: () => void;
  /** With `offer`: update the article, leaving the introduction out. */
  onDecline?: () => void;
}

export function ArticleDetailsDialog({
  item,
  offer,
  onClose,
  onSaved,
  onDecline,
}: ArticleDetailsDialogProps) {
  const [introduction, setIntroduction] = useState(item.introduction ?? offer ?? "");
  const [tags, setTags] = useState(item.publicTags);
  const [saving, setSaving] = useState(false);
  const article = item.payloadType === "blog_post";
  const offering = offer !== undefined;
  const live = item.state === "published";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await updatePublicItem(item.id, {
        publicTags: tags,
        ...(article && { introduction }),
      });
      if (!offering) toast.success(live ? "Saved. It's on the live page." : "Saved.");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't save changes.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="surface-overlay">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>
              {offering ? "Add an introduction?" : article ? "Introduction & tags" : "Tags"}
            </DialogTitle>
            <DialogDescription className="text-ink-muted">
              {offering
                ? "This article has none. Your note's description is filled in; change it or leave it out."
                : live
                  ? "Changes show on the live page as soon as you save."
                  : "Readers see these once it's published."}
            </DialogDescription>
          </DialogHeader>
          <ArticleDetailFields
            contentNodeId={item.contentNodeId}
            withIntroduction={article}
            introduction={introduction}
            onIntroduction={setIntroduction}
            tags={tags}
            onTags={setTags}
          />
          <DialogFooter className="gap-2 sm:space-x-0">
            <button type="button" className={secondaryBtn} onClick={offering ? onDecline : onClose}>
              {offering ? "Update without it" : "Cancel"}
            </button>
            <button type="submit" className={primaryBtn} disabled={saving}>
              {saving ? "Saving…" : offering ? "Update with it" : "Save"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
