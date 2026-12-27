import type { CSSProperties } from "react";
import { getImageProps } from "next/image";
import { preload } from "react-dom";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import "./thinketh-lockup.css";

/**
 * The thinketh logo as the home page draws it: the engraving bare (no ring, no tile), a
 * serif wordmark over a small mono tagline, and a thin horizon line the tree stands on.
 * The default top bar (NavBar) and the IDE's (NotesLogo) both render this, so the two
 * cannot drift apart. The look lives in thinketh-lockup.css.
 *
 * The engraving is cream line art whose shading is its alpha channel (about 98% of its
 * visible pixels are partial alpha, in one narrow cream band), so it is painted as a CSS
 * mask filled with the bar's ink
 * colour rather than shown as an <img>: it recolours with the Look and the light/dark mode
 * instead of needing a dark tile to stay legible on a light bar. Nothing here names a colour.
 *
 * The 790x800 original is ~770 KB, so the mask is Next's optimised rendition (the URL
 * `next/image` would have used), cached like any other image, never the file itself. It is
 * preloaded so the tree is there on first paint rather than popping in after it.
 *
 * Decorative parts are aria-hidden; the text names the link. The wrapping <Link> must not
 * carry an aria-label that omits it (WCAG 2.5.3), and must be a flex box that stretches to
 * the bar's height so the tree and the line sit on the bar's bottom edge.
 */
const BOX = { bar: 60, compact: 46 } as const;

export type ThinkethLockupSize = keyof typeof BOX;

export default function ThinkethLockup({ size }: { size: ThinkethLockupSize }) {
  // Fixed width gives the 1x and 2x renditions; `src` is the larger, which serves every density.
  const { props } = getImageProps({ src: tree, alt: "", width: BOX[size], height: BOX[size] });
  preload(props.src, { as: "image", fetchPriority: "high" });

  return (
    <span className={`th-lockup th-lockup-${size}`}>
      <span aria-hidden="true" className="th-lockup-line" />
      <span
        aria-hidden="true"
        className="th-lockup-tree"
        style={{ "--th-lockup-art": `url("${props.src}")` } as CSSProperties}
      />
      <span className="th-lockup-name">
        <span className="th-lockup-word">thinketh</span>
        <span className="th-lockup-tag">Digital knowledge garden</span>
      </span>
    </span>
  );
}
