"use client";

/** Change a section: its name, where it is, and its description. Opened from the Publishing panel. */

import { useId, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/core/utils";
import { deletePublicPath, updatePublicPath } from "../../lib/client-api";
import {
  newSectionTitles,
  parentRename,
  planLocation,
  type ParentRename,
  type PlacedThing,
  type Placement,
} from "../../lib/location";
import { findSection, summarize, type SiteMapSection, type SiteMapSite } from "../../lib/site-map";
import { readSegments } from "../../lib/slug";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import {
  dangerBtn,
  errorCls,
  fieldCls,
  helpCls,
  labelCls,
  linkBtn,
  mapDialogCls,
  primaryBtn,
  secondaryBtn,
} from "../form-styles";
import { LocationMap } from "../location/LocationMap";
import { PathField } from "../location/PathField";

/** The dialog for whichever section is open for editing. Rendered once, by the panel. */
export function EditSectionDialog() {
  const sites = usePublishTreeStore((s) => s.sites);
  const editPathId = usePublishTreeStore((s) => s.editPathId);
  const found = findSection(sites ?? [], editPathId);
  if (!found) return null;
  return (
    <SectionForm
      key={found.section.id}
      {...found}
      onClose={() => usePublishTreeStore.getState().setEditPathId(null)}
    />
  );
}

interface SectionFormProps {
  site: SiteMapSite;
  section: SiteMapSection;
  onClose: () => void;
}

function SectionForm({ site, section, onClose }: SectionFormProps) {
  const id = useId();
  const [title, setTitle] = useState(section.title);
  // The address never follows the name: changing a live address is its own decision.
  // Null while it is where it was.
  const [chosen, setChosen] = useState<Placement | null>(null);
  const [description, setDescription] = useState(section.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);

  const thing: PlacedThing = { kind: "section", id: section.id };
  const placement = chosen ?? { siteId: site.id, parentId: section.parentId, add: [], end: section.slug };
  const plan = planLocation(site, placement, thing, section.slug);
  const within = newSectionTitles(plan.add).map((t, i) => ({ title: t, slug: plan.add[i] }));
  const moved = placement.parentId !== section.parentId || within.length > 0 || plan.end !== section.slug;
  const rename = moved ? parentRename(site, section.id, readSegments(plan.path)) : null;
  const changed =
    title.trim() !== section.title || moved || description.trim() !== (section.description ?? "");
  const ready = changed && title.trim() !== "" && plan.ok && !busy;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const { redirected } = await updatePublicPath(section.id, {
        title: title.trim(),
        ...(moved && { slug: plan.end, parentId: placement.parentId, within }),
        description: description.trim() || null,
      });
      if (redirected === false) {
        toast.warning("Saved, but the old address couldn't be kept", {
          description: "Another site already uses it for a redirect. Links to the old address won't work.",
        });
      } else {
        toast.success(redirected ? "Saved. Old links lead to the new address." : "Saved.");
      }
      await usePublishTreeStore.getState().load();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The section couldn't be saved.");
      setBusy(false);
      void usePublishTreeStore.getState().load();
    }
  }

  /** Rename the section this one is inside, instead of moving this one. */
  async function handleParentRename({ section: parent, slug }: ParentRename) {
    const store = usePublishTreeStore.getState();
    const change = async (to: string) => {
      const { redirected } = await updatePublicPath(parent.id, { slug: to });
      await store.load();
      return redirected;
    };
    setBusy(true);
    setError(null);
    try {
      const redirected = await change(slug);
      setChosen(null);
      toast.success(`${parent.title} is now at /${slug}.`, {
        // This dialog stays open and makes the rest of the page inert.
        className: "pointer-events-auto",
        description: redirected === false ? "Links to the old address won't work: another site uses it." : undefined,
        action: {
          label: "Undo",
          onClick: () =>
            void change(parent.slug).then(
              () => toast.success(`${parent.title} is back at /${parent.slug}.`),
              () => toast.error("That couldn't be undone."),
            ),
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : `${parent.title} couldn't be changed.`);
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    setError(null);
    try {
      await deletePublicPath(section.id);
      toast.success(`"${section.title}" deleted.`);
      onClose();
      await usePublishTreeStore.getState().load();
    } catch (err) {
      setConfirmingDelete(false);
      setError(err instanceof Error ? err.message : "The section couldn't be deleted.");
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className={mapDialogCls}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          nameRef.current?.select();
        }}
        // A stray click must not lose typed changes, and Undo in a message is not "outside".
        onInteractOutside={(e) => {
          if (changed || (e.target as Element).closest("[data-sonner-toaster]")) e.preventDefault();
        }}
      >
        <form onSubmit={handleSave} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle>Edit {section.title}</DialogTitle>
            <DialogDescription className="text-ink-muted">
              {site.name} · {summarize(section)}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-6 md:grid-cols-2">
            <LocationMap
              sites={[site]}
              selected={placement}
              onSelect={(siteId, parentId) => setChosen({ ...placement, siteId, parentId })}
              ghosts={[
                ...within.map((s) => ({ ...s, tag: "New" })),
                { title: title.trim() || section.title, slug: plan.end, tag: "This section" },
              ]}
              moving={section}
            />
            <div className="min-w-0 space-y-4">
              <div>
                <label htmlFor={`${id}-title`} className={labelCls}>Name</label>
                <input
                  ref={nameRef}
                  id={`${id}-title`}
                  className={fieldCls}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <PathField
                sites={[site]}
                site={site}
                placement={placement}
                plan={plan}
                thing={thing}
                onChange={setChosen}
              >
                {rename ? (
                  <RenameOffer
                    rename={rename}
                    busy={busy}
                    onRename={() => void handleParentRename(rename)}
                    onKeep={() => setChosen({ ...placement, parentId: section.parentId, add: [] })}
                  />
                ) : moved && plan.ok && within.length === 0 ? (
                  <p className={helpCls}>Links to the old address, and to the articles under it, will lead here.</p>
                ) : undefined}
              </PathField>
              <div>
                <label htmlFor={`${id}-description`} className={labelCls}>Description (optional)</label>
                <textarea
                  id={`${id}-description`}
                  className={fieldCls}
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
                <p className={helpCls}>Shown at the top of the section&apos;s page.</p>
              </div>
            </div>
          </div>
          {error && <p role="alert" className={errorCls}>{error}</p>}
          {confirmingDelete ? (
            <DialogFooter className="items-center gap-2 sm:space-x-0">
              <p className="text-sm sm:mr-auto">Delete {section.title}? This can&apos;t be undone.</p>
              <button type="button" className={secondaryBtn} onClick={() => setConfirmingDelete(false)}>
                Keep it
              </button>
              <button type="button" className={dangerBtn} disabled={busy} onClick={handleDelete}>
                Delete section
              </button>
            </DialogFooter>
          ) : (
            <DialogFooter className="gap-2 sm:space-x-0">
              <button
                type="button"
                className={cn(secondaryBtn, "sm:mr-auto")}
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 className="h-4 w-4" aria-hidden /> Delete
              </button>
              <button type="button" className={secondaryBtn} onClick={onClose}>Cancel</button>
              <button type="submit" className={primaryBtn} disabled={!ready}>
                {busy ? "Saving…" : "Save"}
              </button>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameOffer(props: {
  rename: ParentRename;
  busy: boolean;
  onRename: () => void;
  onKeep: () => void;
}) {
  const { section, slug, articles } = props.rename;
  return (
    <>
      <p className={helpCls}>
        /{section.slug} belongs to {section.title}. Change it there, or save to make /{slug} a new section.
      </p>
      <p className="flex flex-wrap gap-x-4 gap-y-1">
        <button type="button" className={linkBtn} disabled={props.busy} onClick={props.onRename}>
          Change {section.title} to /{slug}
          {articles > 0 && ` (moves ${articles} ${articles === 1 ? "article" : "articles"})`}
        </button>
        <button type="button" className={linkBtn} disabled={props.busy} onClick={props.onKeep}>
          Keep /{section.slug}
        </button>
      </p>
    </>
  );
}
