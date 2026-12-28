"use client";

/**
 * "Publish content" from the site map: choose a note from the tree, then the
 * usual publish dialog opens for it, on the site or section it was chosen from.
 */

import { useState } from "react";
import { FilePlus2 } from "lucide-react";
import { ContentTreePicker, useWorkspaceViewOptions } from "@/components/content/pickers/ContentTreePicker";
import { usePublishStore } from "../../state/publish-store";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { PublishDialog } from "../dialogs/PublishDialog";
import { openNote } from "./open-note";
import type { RowMenuItem } from "./RowMenu";

// Module-level: the picker reloads its tree when this set changes identity.
const NOTES_ONLY: ReadonlySet<string> = new Set(["note"]);

/** Add `item` to a menu and render `element` outside the row, so its clicks stay its own. */
export function usePublishContent(
  anchor: React.RefObject<HTMLElement | null>,
  siteId: string,
  sectionId?: string,
) {
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
  const [note, setNote] = useState<{ id: string; title: string } | null>(null);
  const { views, defaultViewId } = useWorkspaceViewOptions();

  const item: RowMenuItem = {
    label: "Publish content",
    icon: FilePlus2,
    onSelect: () => setPickerAnchor(anchor.current),
  };

  const element = (
    <>
      {pickerAnchor && (
        <ContentTreePicker
          anchorEl={pickerAnchor}
          eligibleTypes={NOTES_ONLY}
          views={views}
          defaultViewId={defaultViewId}
          searchPlaceholder="Choose a note to publish…"
          onPick={(target) => {
            setPickerAnchor(null);
            setNote({ id: target.id, title: target.title });
          }}
          onClose={() => setPickerAnchor(null)}
        />
      )}
      {note && (
        <PublishDialog
          contentNodeId={note.id}
          contentTitle={note.title}
          from={{ siteId, sectionId }}
          onClose={() => setNote(null)}
          onChanged={async () => {
            // Show what was just published.
            if (sectionId) usePublishTreeStore.getState().setPathExpanded(sectionId, true);
            usePublishTreeStore.getState().refresh();
            usePublishStore.getState().touchLinkedItems();
          }}
          // The list of problems lives with the note, so go there.
          onNeedsReview={() => openNote(note.id, note.title, true)}
        />
      )}
    </>
  );

  return { item, element };
}
