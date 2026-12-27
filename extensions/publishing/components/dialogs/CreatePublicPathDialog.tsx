"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createSection } from "../../lib/client-api";
import { newSectionTitles, planLocation, type PlacedThing, type Placement } from "../../lib/location";
import type { SiteMapSection, SiteMapSite } from "../../lib/site-map";
import { slugify, titleFromSlug } from "../../lib/slug";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { errorCls, fieldCls, labelCls, mapDialogCls, primaryBtn, secondaryBtn } from "../form-styles";
import { LocationMap } from "../location/LocationMap";
import { PathField } from "../location/PathField";

const SECTION: PlacedThing = { kind: "section" };

interface CreatePublicPathDialogProps {
  site: SiteMapSite;
  /** Start inside this section; otherwise at the top of the site. */
  parent?: SiteMapSection;
  onClose: () => void;
}

export function CreatePublicPathDialog({ site, parent, onClose }: CreatePublicPathDialogProps) {
  const id = useId();
  const [placement, setPlacement] = useState<Placement>({
    siteId: site.id,
    parentId: parent?.id ?? null,
    add: [],
    end: null,
  });
  // The name and the path fill each other in until both are typed.
  const [title, setTitle] = useState("");
  const [nameTyped, setNameTyped] = useState(false);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const plan = planLocation(site, placement, SECTION, slugify(title));
  const within = newSectionTitles(plan.add).map((t, i) => ({ title: t, slug: plan.add[i] }));
  const ready = Boolean(title.trim() && plan.ok);

  function choose(next: Placement) {
    setPlacement(next);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    const tree = usePublishTreeStore.getState();
    try {
      await createSection({
        title: title.trim(),
        slug: plan.end,
        tenantId: site.id,
        parentId: placement.parentId,
        within,
        description: description.trim() || undefined,
      });
      if (placement.parentId) tree.setPathExpanded(placement.parentId, true);
      await tree.load();
      toast.success("Section created.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The section couldn't be created.");
      setBusy(false);
      void tree.load();
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={mapDialogCls}>
        <form onSubmit={handleSubmit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>New section</DialogTitle>
            <DialogDescription className="text-ink-muted">A group of articles on {site.name}.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-6 md:grid-cols-2">
            <LocationMap
              sites={[site]}
              selected={placement}
              onSelect={(siteId, parentId) => choose({ ...placement, siteId, parentId })}
              ghosts={[
                ...within.map((s) => ({ ...s, tag: "New" })),
                { title: title.trim() || "Your new section", slug: plan.end, tag: "New" },
              ]}
            />
            <div className="min-w-0 space-y-4">
              <div>
                <label htmlFor={`${id}-title`} className={labelCls}>Name</label>
                <input
                  id={`${id}-title`}
                  className={fieldCls}
                  value={title}
                  placeholder="Field Guide"
                  maxLength={120}
                  autoFocus
                  onChange={(e) => {
                    setTitle(e.target.value);
                    setNameTyped(e.target.value !== "");
                  }}
                />
              </div>
              <PathField
                sites={[site]}
                site={site}
                placement={placement}
                plan={plan}
                thing={SECTION}
                onChange={(next) => {
                  if (!nameTyped) setTitle(next.end ? titleFromSlug(next.end) : "");
                  choose(next);
                }}
              />
              <div>
                <label htmlFor={`${id}-description`} className={labelCls}>Description (optional)</label>
                <input
                  id={`${id}-description`}
                  className={fieldCls}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </div>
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
