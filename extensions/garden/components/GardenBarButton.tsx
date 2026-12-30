"use client";

/**
 * The empty middle of the top bar. No hover tint and no drawn handle: the cursor
 * is the only cue (panel chrome stays quiet).
 */

import { preloadGarden } from "../concepts";
import { useGardenStore } from "../state/garden-store";

export function GardenBarButton() {
  const available = useGardenStore((s) => s.available);
  const open = useGardenStore((s) => s.open);
  const toggle = useGardenStore((s) => s.toggle);
  if (!available) return null;
  const label = open ? "Back to notes" : "Open the garden";
  return (
    <button
      type="button"
      onClick={toggle}
      onPointerEnter={preloadGarden}
      aria-expanded={open}
      aria-label={label}
      title={label}
      className="mx-3 min-w-8 flex-1 cursor-pointer self-stretch"
    />
  );
}
