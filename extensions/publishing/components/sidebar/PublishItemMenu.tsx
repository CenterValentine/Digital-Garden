"use client";

/**
 * 3-dot dropdown menu for a PublishItem row.
 *
 * Five actions, in order of frequency:
 *   - Copy public URL  (pure client-side clipboard write)
 *   - Edit metadata    (title + slug → PATCH; slug change auto-creates a redirect)
 *   - Move to path     (pathId + slug → PATCH; MoveArticleDialog)
 *   - Archive          (state → archived; reversible by re-publishing)
 *   - Delete           (soft-delete; sets deletedAt; reversal requires admin work)
 *
 * Each destructive action (Archive, Delete) confirms before firing.
 * Each successful action calls onRefresh() so the parent re-fetches.
 */

import { useState } from "react";
import {
  MoreHorizontal,
  Link as LinkIcon,
  Pencil,
  FolderInput,
  Archive,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/client/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  absoluteAddress,
  archiveItem,
  deleteItem,
  updatePublicItem,
} from "../../lib/client-api";
import type { PublishItemSummary } from "../../state/publish-store";
import { dangerBtn, fieldCls, helpCls, labelCls, primaryBtn, secondaryBtn } from "../form-styles";
import { MoveArticleDialog } from "../dialogs/MoveArticleDialog";

interface PublishItemMenuProps {
  item: PublishItemSummary;
  onRefresh: () => void;
}

type DialogMode = "edit" | "move" | "archive" | "delete" | null;

export function PublishItemMenu({ item, onRefresh }: PublishItemMenuProps) {
  const [dialog, setDialog] = useState<DialogMode>(null);

  return (
    <>
      {/*
        Visual style mirrors the file-tree ContextMenu in
        components/content/context-menu/ContextMenu.tsx so all the IDE's
        actionable menus feel like one affordance. Item styling, container
        backdrop, icon opacity, and destructive hover colors are all from
        that source. See BACKLOG: context-menu unification for the
        long-term plan to share a single Menu primitive.
       */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded text-ink-muted hover:text-ink"
            title="More options"
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="min-w-[200px] rounded-md border border-(--edge) surface-overlay shadow-lg p-1"
        >
          <DropdownMenuItem
            onSelect={() => handleCopyUrl(item)}
            className="flex items-center gap-2 px-2.5 py-1 text-sm rounded-sm text-ink hover:bg-primary-fill/10 hover:text-ink-accent focus:bg-primary-fill/10 focus:text-ink-accent cursor-pointer"
          >
            <LinkIcon className="h-4 w-4 shrink-0 opacity-70" />
            <span className="truncate">Copy public URL</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => setDialog("edit")}
            className="flex items-center gap-2 px-2.5 py-1 text-sm rounded-sm text-ink hover:bg-primary-fill/10 hover:text-ink-accent focus:bg-primary-fill/10 focus:text-ink-accent cursor-pointer"
          >
            <Pencil className="h-4 w-4 shrink-0 opacity-70" />
            <span className="truncate">Edit title &amp; slug</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => setDialog("move")}
            className="flex items-center gap-2 px-2.5 py-1 text-sm rounded-sm text-ink hover:bg-primary-fill/10 hover:text-ink-accent focus:bg-primary-fill/10 focus:text-ink-accent cursor-pointer"
          >
            <FolderInput className="h-4 w-4 shrink-0 opacity-70" />
            <span className="truncate">Move to another section</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator className="my-1 mx-1 h-px bg-wash-2" />
          <DropdownMenuItem
            onSelect={() => setDialog("archive")}
            className="flex items-center gap-2 px-2.5 py-1 text-sm rounded-sm text-ink hover:bg-primary-fill/10 hover:text-ink-accent focus:bg-primary-fill/10 focus:text-ink-accent cursor-pointer"
          >
            <Archive className="h-4 w-4 shrink-0 opacity-70" />
            <span className="truncate">Archive</span>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => setDialog("delete")}
            className="flex items-center gap-2 px-2.5 py-1 text-sm rounded-sm text-ink hover:bg-destructive-fill/10 hover:text-ink-danger focus:bg-destructive-fill/10 focus:text-ink-danger cursor-pointer"
          >
            <Trash2 className="h-4 w-4 shrink-0 opacity-70" />
            <span className="truncate text-ink-danger">Delete permanently</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {dialog === "edit" && (
        <EditMetadataDialog
          item={item}
          onClose={() => setDialog(null)}
          onSuccess={() => {
            setDialog(null);
            onRefresh();
          }}
        />
      )}
      {dialog === "move" && (
        <MoveArticleDialog
          item={item}
          onClose={() => setDialog(null)}
          onMoved={(redirected) => {
            toastSaved("Moved.", redirected);
            setDialog(null);
            onRefresh();
          }}
        />
      )}
      {dialog === "archive" && (
        <ConfirmDialog
          title="Archive this item?"
          body="Archived items disappear from the public site and from your IDE's default working set. You can restore by re-publishing."
          confirmLabel="Archive"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            try {
              await archiveItem(item.id);
              toast.success("Archived.");
              setDialog(null);
              onRefresh();
            } catch {
              toast.error("Archive failed.");
            }
          }}
        />
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          title="Delete permanently?"
          body="This removes the item from your IDE entirely. The underlying content note isn't deleted — only this publication."
          confirmLabel="Delete"
          destructive
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            try {
              await deleteItem(item.id);
              toast.success("Deleted.");
              setDialog(null);
              onRefresh();
            } catch {
              toast.error("Delete failed.");
            }
          }}
        />
      )}
    </>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────

function toastSaved(message: string, redirected: boolean | null) {
  if (redirected === false) {
    toast.warning(`${message} The old address won't redirect: another site already uses it.`);
  } else {
    toast.success(redirected ? `${message} The old address leads here.` : message);
  }
}

function handleCopyUrl(item: PublishItemSummary) {
  if (!item.publicUrl) {
    toast.error("No address yet: its section is on a different site.");
    return;
  }
  const url = absoluteAddress(item.publicUrl);
  void navigator.clipboard.writeText(url).then(
    () => toast.success("URL copied", { description: url }),
    () => toast.error("Couldn't access clipboard."),
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Edit metadata dialog
// ─────────────────────────────────────────────────────────────────────────

function EditMetadataDialog({
  item,
  onClose,
  onSuccess,
}: {
  item: PublishItemSummary;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [title, setTitle] = useState(item.publicTitle ?? "");
  const [slug, setSlug] = useState(item.slug);
  const [submitting, setSubmitting] = useState(false);

  const trimmedTitle = title.trim();
  const trimmedSlug = slug.trim().toLowerCase();
  const hasChanges =
    trimmedTitle !== (item.publicTitle ?? "") || trimmedSlug !== item.slug;
  const valid = trimmedSlug.length > 0 && /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/.test(trimmedSlug);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!hasChanges || !valid || submitting) return;
    setSubmitting(true);
    try {
      const body: { publicTitle?: string; slug?: string } = {};
      if (trimmedTitle !== (item.publicTitle ?? "")) body.publicTitle = trimmedTitle;
      if (trimmedSlug !== item.slug) body.slug = trimmedSlug;
      const { redirected } = await updatePublicItem(item.id, body);
      toastSaved("Saved.", redirected);
      onSuccess();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Couldn't save changes.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="surface-overlay">
        <DialogHeader>
          <DialogTitle>Edit publication</DialogTitle>
          <DialogDescription>
            Change the public title or the end of the address. If it has
            been live, the old address leads to the new one.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className={labelCls}>
              Public title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Defaults to the content note's title"
              className={fieldCls}
            />
          </div>
          <div>
            <label className={labelCls}>End of the address</label>
            <input
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              required
              pattern="^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$"
              className={`${fieldCls} font-mono`}
            />
            <p className={helpCls}>
              Lowercase letters, numbers, hyphens. No leading/trailing hyphen.
            </p>
          </div>
          <DialogFooter>
            <button
              type="button"
              onClick={onClose}
              className={secondaryBtn}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!hasChanges || !valid || submitting}
              className={primaryBtn}
            >
              {submitting ? "Saving…" : "Save"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Confirm dialog (used by Archive + Delete)
// ─────────────────────────────────────────────────────────────────────────

function ConfirmDialog({
  title,
  body,
  confirmLabel,
  destructive,
  onClose,
  onConfirm,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  destructive?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}) {
  const [submitting, setSubmitting] = useState(false);

  async function handleConfirm() {
    setSubmitting(true);
    try {
      await onConfirm();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="surface-overlay">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <button
            type="button"
            onClick={onClose}
            className={secondaryBtn}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting}
            className={destructive ? dangerBtn : primaryBtn}
          >
            {submitting ? "Working…" : confirmLabel}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
