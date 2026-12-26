"use client";

/**
 * The section selected in the Publishing panel: its name, address and
 * description. Shown in the right sidebar through `rightSidebarPanel`.
 */

import { useId, useState } from "react";
import { Copy, ExternalLink, FolderPlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/core/utils";
import { useMobileUiStore } from "@/state/mobile-ui-store";
import { useRightPanelCollapseStore } from "@/state/right-panel-collapse-store";
import { useRightSidebarStateStore } from "@/state/right-sidebar-state-store";
import { absoluteAddress, deletePublicPath, displayAddress, updatePublicPath } from "../../lib/client-api";
import { findSection, summarize, type SiteMapSection, type SiteMapSite } from "../../lib/site-map";
import { INVALID_SLUG_ERROR, isValidSlug } from "../../lib/slug";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { CreatePublicPathDialog } from "../dialogs/CreatePublicPathDialog";
import { errorCls, fieldCls, helpCls, labelCls, primaryBtn, secondaryBtn } from "../form-styles";

/** Show a section's details in the right sidebar. */
export function openSectionDetails(sectionId: string): void {
  usePublishTreeStore.getState().setSelectedPathId(sectionId);
  useRightSidebarStateStore.getState().setViewPanelOpen(true);
  useRightPanelCollapseStore.getState().setCollapsed(false);
  // On a phone both sidebars are drawers: swap this one for the details.
  const { openDrawer, setOpenDrawer } = useMobileUiStore.getState();
  if (openDrawer) setOpenDrawer("right");
}

export function SectionDetails() {
  const sites = usePublishTreeStore((s) => s.sites);
  const selectedPathId = usePublishTreeStore((s) => s.selectedPathId);
  const found = findSection(sites ?? [], selectedPathId);
  if (!found) {
    return (
      <p className="px-4 py-10 text-center text-xs text-gray-600 dark:text-gray-300">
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
  const [slug, setSlug] = useState(section.slug);
  const [description, setDescription] = useState(section.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [creating, setCreating] = useState(false);

  const url = section.publicUrl === null ? null : absoluteAddress(section.publicUrl);
  const moved = slug !== section.slug;
  const slugError = moved && !isValidSlug(slug) ? INVALID_SLUG_ERROR : null;
  const changed =
    title.trim() !== section.title || moved || description.trim() !== (section.description ?? "");
  const ready = changed && title.trim() !== "" && !slugError && !busy;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const { redirected } = await updatePublicPath(section.id, {
        title: title.trim(),
        slug,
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "The section couldn't be saved.");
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
    <div className="h-full overflow-y-auto px-4 py-4 text-gray-900 dark:text-gray-100">
      {creating && (
        <CreatePublicPathDialog site={site} parent={section} onClose={() => setCreating(false)} />
      )}
      <h3 className="text-sm font-semibold">{section.title}</h3>
      <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-300">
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

      <form onSubmit={handleSave} className="mt-5 space-y-4">
        <div>
          <label htmlFor={`${id}-title`} className={labelCls}>Name</label>
          <input id={`${id}-title`} className={fieldCls} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label htmlFor={`${id}-slug`} className={labelCls}>Address</label>
          {url && (
            <p className="break-all font-mono text-xs text-gray-600 dark:text-gray-300">
              {displayAddress(url).slice(0, -section.slug.length)}
              {slug}
            </p>
          )}
          <input
            id={`${id}-slug`}
            className={cn(fieldCls, "mt-1 font-mono")}
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
          />
          {slugError ? (
            <p className={errorCls}>{slugError}</p>
          ) : (
            moved && <p className={helpCls}>Links to the old address, and to the articles under it, will lead here.</p>
          )}
        </div>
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

      <div className="mt-6 flex flex-wrap gap-2 border-t border-gray-200 pt-4 dark:border-white/10">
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
                className="rounded-md bg-rose-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-rose-800 disabled:opacity-50"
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
