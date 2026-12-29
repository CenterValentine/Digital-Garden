/**
 * A cover as background styles, or undefined when there is no usable image.
 *
 * The address is author data and the server writes it into a style attribute, so
 * it may not carry CSS of its own. Pinned by `pnpm publishing:safety:check`.
 */

import type { CSSProperties } from "react";
import type { CoverPosition } from "@/lib/database/generated/prisma";

/** An image address as a CSS `url("…")`, or undefined if it isn't a web or site address. */
export function cssImageUrl(address: string | null | undefined): string | undefined {
  const value = address?.trim();
  if (!value || !/^(https?:\/\/|\/(?!\/))/i.test(value)) return undefined;
  return `url("${value.replace(/["\\\n\r\f]/g, (char) => encodeURIComponent(char))}")`;
}

export function coverStyle(
  address: string | null | undefined,
  position?: CoverPosition | null,
): CSSProperties | undefined {
  const backgroundImage = cssImageUrl(address);
  if (!backgroundImage) return undefined;
  return { backgroundImage, backgroundSize: "cover", backgroundPosition: position ?? "center" };
}
