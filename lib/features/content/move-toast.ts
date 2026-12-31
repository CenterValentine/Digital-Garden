/**
 * The "Moved …" confirmation with an Undo button (#189), shared by every
 * targeted move: the context menu's Move flyout and tree cut/paste.
 */

import { toast } from "sonner";
import { TOAST_DURATION_MS } from "@/lib/core/toast-durations";
import { undoMoves, type MoveUndoEntry } from "@/lib/features/content/move";

export function toastMovedWithUndo(
  message: string,
  undo: MoveUndoEntry[],
  options: { id?: string | number; variant?: "success" | "warning"; description?: string } = {},
): void {
  const show = options.variant === "warning" ? toast.warning : toast.success;
  show(message, {
    id: options.id,
    description: options.description,
    duration: TOAST_DURATION_MS.undo,
    action:
      undo.length > 0
        ? { label: "Undo", onClick: () => void runUndo(undo) }
        : undefined,
  });
}

async function runUndo(undo: MoveUndoEntry[]): Promise<void> {
  const pending = toast.loading("Undoing move…");
  const restored = await undoMoves(undo);
  window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
  if (restored === undo.length) {
    toast.success(restored === 1 ? "Moved back" : `Moved ${restored} items back`, {
      id: pending,
    });
  } else if (restored === 0) {
    toast.error("Couldn't undo the move", { id: pending });
  } else {
    toast.warning(`Moved ${restored} of ${undo.length} items back`, { id: pending });
  }
}
