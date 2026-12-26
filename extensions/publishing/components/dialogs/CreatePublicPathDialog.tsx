"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/core/utils";
import { absoluteAddress, createSection, displayAddress } from "../../lib/client-api";
import type { SiteMapSection, SiteMapSite } from "../../lib/site-map";
import { useAutoSlug } from "../../lib/use-auto-slug";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { errorCls, fieldCls, labelCls, primaryBtn, secondaryBtn } from "../form-styles";

interface CreatePublicPathDialogProps {
  site: SiteMapSite;
  /** Create it inside this section; otherwise at the top of the site. */
  parent?: SiteMapSection;
  onClose: () => void;
}

export function CreatePublicPathDialog({ site, parent, onClose }: CreatePublicPathDialogProps) {
  const id = useId();
  const [title, setTitle] = useState("");
  const { slug, setSlug, syncFromTitle, error: slugError } = useAutoSlug();
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const base = displayAddress(absoluteAddress(parent?.publicUrl ?? site.publicUrl ?? "")).replace(/\/$/, "");
  const ready = Boolean(title.trim() && slug && !slugError);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await createSection({
        title: title.trim(),
        slug,
        tenantId: site.id,
        parentId: parent?.id,
        description: description.trim() || undefined,
      });
      const tree = usePublishTreeStore.getState();
      if (parent) tree.setPathExpanded(parent.id, true);
      await tree.load();
      toast.success("Section created.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The section couldn't be created.");
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto text-gray-900 dark:text-gray-100">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New section</DialogTitle>
            <DialogDescription className="text-gray-600 dark:text-gray-300">
              {parent ? `Inside ${parent.title}, on ${site.name}.` : `On ${site.name}.`}
            </DialogDescription>
          </DialogHeader>
          <div>
            <label htmlFor={`${id}-title`} className={labelCls}>Name</label>
            <input
              id={`${id}-title`}
              className={fieldCls}
              value={title}
              placeholder="Field Guide"
              autoFocus
              onChange={(e) => {
                setTitle(e.target.value);
                syncFromTitle(e.target.value);
              }}
            />
          </div>
          <div>
            <label htmlFor={`${id}-slug`} className={labelCls}>Address</label>
            <p className="break-all font-mono text-xs text-gray-600 dark:text-gray-300">
              {base}/{slug || "…"}
            </p>
            <input
              id={`${id}-slug`}
              className={cn(fieldCls, "mt-1 font-mono")}
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            />
            {slugError && <p className={errorCls}>{slugError}</p>}
          </div>
          <div>
            <label htmlFor={`${id}-description`} className={labelCls}>Description (optional)</label>
            <input
              id={`${id}-description`}
              className={fieldCls}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          {error && <p role="alert" className={errorCls}>{error}</p>}
          <DialogFooter className="gap-2 sm:space-x-0">
            <button type="button" className={secondaryBtn} onClick={onClose}>Cancel</button>
            <button type="submit" className={primaryBtn} disabled={!ready || busy}>
              {busy ? "Creating…" : "Create section"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
