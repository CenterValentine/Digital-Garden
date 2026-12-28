"use client";

/** Move an article: the same Location map and path field as publishing it. */

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createMissingSections, updatePublicItem } from "../../lib/client-api";
import { newSectionTitles, planLocation, sectionChain, type PlacedThing, type Placement } from "../../lib/location";
import { isMisplaced } from "../../lib/predicates";
import type { PublishItemSummary } from "../../state/publish-store";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { errorCls, mapDialogCls, primaryBtn, secondaryBtn } from "../form-styles";
import { LocationMap } from "../location/LocationMap";
import { PathField } from "../location/PathField";

interface MoveArticleDialogProps {
  item: PublishItemSummary;
  onClose: () => void;
  /** `redirected`: whether its old address leads to the new one (null: nothing to keep). */
  onMoved: (redirected: boolean | null) => void;
}

export function MoveArticleDialog({ item, onClose, onMoved }: MoveArticleDialogProps) {
  const allSites = usePublishTreeStore((s) => s.sites);
  const failed = usePublishTreeStore((s) => s.failed);
  const load = usePublishTreeStore((s) => s.load);
  const [chosen, setChosen] = useState<Placement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  // A move stays on the article's site. A misplaced one may take any section:
  // the server gives it that section's site.
  const misplaced = isMisplaced(item);
  const sites = allSites?.filter((s) => misplaced || s.id === item.tenant?.id) ?? null;
  const thing: PlacedThing = { kind: "article", id: item.id };
  const home = sites?.find((s) => sectionChain(s, item.pathId).length > 0);
  const placement: Placement | null =
    chosen ?? (home ? { siteId: home.id, parentId: item.pathId, add: [], end: item.slug } : null);
  const site = sites?.find((s) => s.id === placement?.siteId);
  const plan = site && placement ? planLocation(site, placement, thing, item.slug) : null;
  const titles = plan ? newSectionTitles(plan.add) : [];
  const changed = plan && (misplaced || plan.add.length > 0 || plan.parent?.id !== item.pathId || plan.end !== item.slug);
  const ready = Boolean(plan?.ok && changed);

  function choose(next: Placement) {
    setChosen(next);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || busy || !plan || !site) return;
    setBusy(true);
    setError(null);
    try {
      let pathId = plan.parent?.id;
      if (plan.add.length > 0) {
        pathId = await createMissingSections(
          site.id,
          plan.parent?.id ?? null,
          plan.add.map((slug, i) => ({ slug, title: titles[i] })),
        );
        // It exists now: if the move fails, a retry must reuse it.
        await load();
        setChosen({ siteId: site.id, parentId: pathId, add: [], end: plan.end });
      }
      const { redirected } = await updatePublicItem(item.id, { pathId, slug: plan.end });
      onMoved(redirected);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The article couldn't be moved.");
      setBusy(false);
      void load();
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className={mapDialogCls}>
        <form onSubmit={handleSubmit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>Move “{item.publicTitle ?? item.slug}”</DialogTitle>
            <DialogDescription className="text-ink-muted">
              If it has been live, its old address will lead to the new one.
            </DialogDescription>
          </DialogHeader>
          {sites === null ? (
            <p role={failed ? "alert" : undefined} className={failed ? errorCls : "text-sm"}>
              {failed ? "Your sections couldn't be loaded. Close this and try again." : "Loading your sections…"}
            </p>
          ) : (
            <div className="grid gap-6 md:grid-cols-2">
              <LocationMap
                sites={sites}
                selected={placement}
                onSelect={(siteId, parentId) =>
                  choose({ siteId, parentId, add: placement?.add ?? [], end: placement?.end ?? item.slug })
                }
                ghosts={
                  plan
                    ? [
                        ...plan.add.map((slug, i) => ({ title: titles[i], slug, tag: "New" })),
                        { title: item.publicTitle ?? item.slug, slug: plan.end, tag: "This article" },
                      ]
                    : []
                }
                movingArticleId={item.id}
              />
              <div className="min-w-0 space-y-4">
                {!plan && <p className="text-sm">Pick a section.</p>}
                {plan && site && placement && (
                  <PathField
                    sites={sites}
                    site={site}
                    placement={placement}
                    plan={plan}
                    thing={thing}
                    onChange={choose}
                  >
                    {!plan.parent && plan.add.length === 0 ? (
                      <p className={errorCls}>Articles live in sections. Pick one, or type a new one before the last part.</p>
                    ) : undefined}
                  </PathField>
                )}
              </div>
            </div>
          )}
          {error && <p role="alert" className={errorCls}>{error}</p>}
          <DialogFooter className="gap-2 sm:space-x-0">
            <button type="button" className={secondaryBtn} onClick={onClose}>Cancel</button>
            <button type="submit" className={primaryBtn} disabled={!ready || busy}>
              {busy ? "Moving…" : "Move"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
