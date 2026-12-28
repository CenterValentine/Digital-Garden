"use client";

/**
 * The section selected in the Publishing panel: its name, address and
 * description. Shown in the right sidebar through `rightSidebarPanel`.
 */

import { useEffect, useId, useRef, useState } from "react";
import { Copy, ExternalLink, FolderPlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useMobileUiStore } from "@/state/mobile-ui-store";
import { useRightPanelCollapseStore } from "@/state/right-panel-collapse-store";
import { useRightSidebarStateStore } from "@/state/right-sidebar-state-store";
import { absoluteAddress, deletePublicPath, updatePublicPath } from "../../lib/client-api";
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
import { CreatePublicPathDialog } from "../dialogs/CreatePublicPathDialog";
import {
  dangerBtn,
  errorCls,
  fieldCls,
  helpCls,
  labelCls,
  linkBtn,
  primaryBtn,
  secondaryBtn,
} from "../form-styles";
import { LocationMap } from "../location/LocationMap";
import { PathField } from "../location/PathField";

/** Show a section's details in the right sidebar. */
export function openSectionDetails(sectionId: string): void {
  usePublishTreeStore.getState().setSelectedPathId(sectionId);
  useRightSidebarStateStore.getState().setViewPanelOpen(true);
  useRightPanelCollapseStore.getState().setCollapsed(false);
  // On a phone both sidebars are drawers: swap this one for the details.
  const { openDrawer, setOpenDrawer } = useMobileUiStore.getState();
  if (openDrawer) setOpenDrawer("right");
}

/** Show them ready to type in, so it is clear something happened even if they were already open. */
export function editSection(sectionId: string): void {
  usePublishTreeStore.getState().setEditPathId(sectionId);
  openSectionDetails(sectionId);
}

export function SectionDetails() {
  const sites = usePublishTreeStore((s) => s.sites);
  const selectedPathId = usePublishTreeStore((s) => s.selectedPathId);
  const found = findSection(sites ?? [], selectedPathId);
  if (!found) {
    return (
      <p className="px-4 py-10 text-center text-xs text-ink-muted">
        Choose a section in the Publishing panel to see its details.
      </p>
    );
  }
  return <SectionForm key={found.section.id} {...found} />;
}

function SectionForm({ site, section }: { site: SiteMapSite; section: SiteMapSection }) {
  const id = useId();
  const [title, setTitle] = useState(section.title);
  // The address never follows the name: changing a live address is its own decision.
  // Null while it is where it was.
  const [chosen, setChosen] = useState<Placement | null>(null);
  const [description, setDescription] = useState(section.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [creating, setCreating] = useState(false);

  const nameRef = useRef<HTMLInputElement>(null);
  const wantsCursor = usePublishTreeStore((s) => s.editPathId === section.id);
  useEffect(() => {
    const name = nameRef.current;
    if (!wantsCursor || !name) return;
    // Scroll this panel only: a plain focus() can also shift the panels around it.
    const panel = name.closest(".overflow-y-auto");
    if (panel) {
      const top = name.getBoundingClientRect().top - panel.getBoundingClientRect().top;
      if (top < 0 || top > panel.clientHeight - 48) panel.scrollTop += top - panel.clientHeight / 3;
    }
    name.focus({ preventScroll: true });
    name.select();
    usePublishTreeStore.getState().setEditPathId(null);
  }, [wantsCursor]);

  const url = section.publicUrl === null ? null : absoluteAddress(section.publicUrl);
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
      setChosen(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The section couldn't be saved.");
      void usePublishTreeStore.getState().load();
    } finally {
      setBusy(false);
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
      await usePublishTreeStore.getState().load();
    } catch (err) {
      setConfirmingDelete(false);
      setError(err instanceof Error ? err.message : "The section couldn't be deleted.");
      setBusy(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto px-4 py-4 text-ink">
      {creating && (
        <CreatePublicPathDialog site={site} parent={section} onClose={() => setCreating(false)} />
      )}
      <h3 className="text-sm font-semibold">{section.title}</h3>
      <p className="mt-0.5 text-xs text-ink-muted">
        {site.name} · {summarize(section)}
      </p>
      {url && (
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={url} target="_blank" rel="noopener noreferrer" className={secondaryBtn}>
            <ExternalLink className="h-4 w-4" aria-hidden /> View
          </a>
          <button
            type="button"
            className={secondaryBtn}
            onClick={() =>
              void navigator.clipboard.writeText(url).then(
                () => toast.success("Address copied"),
                () => toast.error("Couldn't copy the address"),
              )
            }
          >
            <Copy className="h-4 w-4" aria-hidden /> Copy address
          </button>
        </div>
      )}

      <div className="mt-5">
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
      </div>

      <form onSubmit={handleSave} className="mt-5 space-y-4">
        <div>
          <label htmlFor={`${id}-title`} className={labelCls}>Name</label>
          <input ref={nameRef} id={`${id}-title`} className={fieldCls} value={title} onChange={(e) => setTitle(e.target.value)} />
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
        {error && <p role="alert" className={errorCls}>{error}</p>}
        <button type="submit" className={primaryBtn} disabled={!ready}>
          {busy ? "Saving…" : "Save"}
        </button>
      </form>

      <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-4">
        <button type="button" className={secondaryBtn} onClick={() => setCreating(true)}>
          <FolderPlus className="h-4 w-4" aria-hidden /> New section inside
        </button>
        {confirmingDelete ? (
          <div className="w-full space-y-2">
            <p className="text-xs">Delete {section.title}? This can&apos;t be undone.</p>
            <div className="flex gap-2">
              <button type="button" className={secondaryBtn} onClick={() => setConfirmingDelete(false)}>
                Cancel
              </button>
              <button
                type="button"
                className={dangerBtn}
                disabled={busy}
                onClick={handleDelete}
              >
                Delete section
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className={secondaryBtn} onClick={() => setConfirmingDelete(true)}>
            <Trash2 className="h-4 w-4" aria-hidden /> Delete
          </button>
        )}
      </div>
    </div>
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
