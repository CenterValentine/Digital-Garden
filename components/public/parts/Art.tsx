/** The themes' drawings: Thinketh's emblem and Growth Rings' small ring marks. */
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import { markRings, ringPath } from "@/lib/domain/publishing/themes/rings";

/** Three off-center rings around the tree, or around a section's first letter. */
export function Emblem({ letter, size }: { letter?: string; size: "hero" | "head" | "medallion" }) {
  return (
    <span className={`pub-em pub-em--${size}`} aria-hidden>
      <span className="pub-em-glow" />
      <span className="pub-em-ripple" />
      <svg viewBox="0 0 56 56" fill="none" stroke="currentColor" strokeLinecap="round">
        <circle className="pub-em-outer" cx="28" cy="28" r="27" opacity="0.35" strokeDasharray="70 5 40 4 45 6" />
        <circle className="pub-em-middle pub-em-grow" pathLength="1" cx="28.7" cy="27.4" r="23.4" opacity="0.55" />
        <circle className="pub-em-inner pub-em-grow" pathLength="1" cx="27.5" cy="28.5" r="19.8" opacity="0.9" />
      </svg>
      <span className="pub-em-disc">
        {letter ? (
          <b>{letter}</b>
        ) : (
          <Image src={tree} alt="" width={size === "hero" ? 180 : 110} height={size === "hero" ? 180 : 110} priority={size === "hero"} />
        )}
      </span>
    </span>
  );
}

export function RingMark({ articles }: { articles: number }) {
  return (
    <svg className="pub-mark" viewBox="0 0 68 68" aria-hidden>
      {markRings(articles).map((r) => (
        <path key={r} d={ringPath(32, 35, r, 0.1)} />
      ))}
      <circle cx="34" cy="34" r="2.4" />
    </svg>
  );
}
