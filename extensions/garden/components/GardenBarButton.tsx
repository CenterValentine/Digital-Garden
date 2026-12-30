"use client";

/**
 * The empty middle of the top bar. No hover tint and no drawn handle: the cursor
 * is the only cue (panel chrome stays quiet). A mouse press never takes focus, so
 * no ring boxes the bar; keyboard users get a line along its bottom edge.
 */

import { preloadGarden } from "../concepts";
import { useGardenStore } from "../state/garden-store";

export function GardenBarButton() {
  const available = useGardenStore((s) => s.available);
  const open = useGardenStore((s) => s.open);
  const toggle = useGardenStore((s) => s.toggle);
  const prime = useGardenStore((s) => s.prime);
  if (!available) return null;
  const label = open ? "Back to notes" : "Open the garden";
  return (
    <button
      type="button"
      onClick={toggle}
      onMouseDown={(event) => event.preventDefault()}
      onPointerEnter={() => {
        preloadGarden();
        prime();
      }}
      aria-expanded={open}
      aria-label={label}
      className="mx-3 min-w-8 flex-1 cursor-pointer self-stretch outline-none focus-visible:shadow-[inset_0_-2px_0_var(--ring)]"
    />
  );
}
