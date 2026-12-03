/**
 * DuplicateNestedDialog — "Duplicate just the item, or with what's inside?"
 *
 * Every note can hold content (lib/domain/content/containers.ts, 2026-12-02).
 * Duplicating a note that holds content asks which the user means; the
 * default is the item alone (owner D4). A folder isn't asked: duplicating a
 * folder has always meant copying what it holds.
 *
 * Controlled by the caller (LeftSidebarContent's duplicate handler), which
 * opens it only when at least one item being duplicated is a non-folder
 * holding content.
 */

"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/glass/dialog";
import { Button } from "@/components/ui/glass/button";

export interface DuplicateNestedAsk {
  ids: string[];
  /** How to name the item(s): `“Plan”` or "3 items". */
  label: string;
  /** Items nested under the holders being duplicated. */
  nestedCount: number;
}

export function DuplicateNestedDialog({
  ask,
  onChoose,
  onCancel,
}: {
  ask: DuplicateNestedAsk | null;
  onChoose: (includeNested: boolean) => void;
  onCancel: () => void;
}) {
  return (
    <Dialog open={ask !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-w-md">
        {ask && <Body key={ask.ids.join(",")} ask={ask} onChoose={onChoose} onCancel={onCancel} />}
      </DialogContent>
    </Dialog>
  );
}

function Body({
  ask,
  onChoose,
  onCancel,
}: {
  ask: DuplicateNestedAsk;
  onChoose: (includeNested: boolean) => void;
  onCancel: () => void;
}) {
  // Default: the item alone (D4).
  const [includeNested, setIncludeNested] = useState(false);
  const many = ask.nestedCount === 1 ? "1 item" : `${ask.nestedCount} items`;

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Copy className="h-4 w-4" />
          Duplicate {ask.label}
        </DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onChoose(includeNested);
        }}
      >
        <fieldset className="space-y-2">
          <legend className="sr-only">What to duplicate</legend>
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-black/10 p-3 dark:border-white/10">
            <input
              type="radio"
              name="duplicate-scope"
              className="mt-1"
              checked={!includeNested}
              onChange={() => setIncludeNested(false)}
              autoFocus
            />
            <span>
              <span className="block text-sm font-medium">Only this item</span>
              <span className="block text-xs text-muted-foreground">
                The copy starts empty; the {many} inside stay{ask.nestedCount === 1 ? "s" : ""} with the original.
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-black/10 p-3 dark:border-white/10">
            <input
              type="radio"
              name="duplicate-scope"
              className="mt-1"
              checked={includeNested}
              onChange={() => setIncludeNested(true)}
            />
            <span>
              <span className="block text-sm font-medium">With everything inside</span>
              <span className="block text-xs text-muted-foreground">
                Also copies the {many} nested under it.
              </span>
            </span>
          </label>
        </fieldset>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit">Duplicate</Button>
        </div>
      </form>
    </>
  );
}
