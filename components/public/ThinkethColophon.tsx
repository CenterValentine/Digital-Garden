/**
 * "Grown in thinketh" — the small credit at the foot of a free published site
 * (yourname.thinketh.is or thinketh.is/u/yourname). Who sees it is decided by
 * `showsThinkethColophon` (lib/domain/platform/site-brand.ts); custom domains
 * never do. Server component; follows the public page's light/dark theme.
 *
 * Set as a printer's colophon rather than a button: the tree inside its growth
 * rings, a rule fading out to each side, the name beneath.
 */
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";

const RULE = "h-px w-16 from-transparent to-current opacity-50";

export function ThinkethColophon() {
  return (
    <footer className="flex justify-center px-6 pb-12 pt-20">
      <a
        href="https://thinketh.is"
        className="group flex flex-col items-center rounded-md px-4 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-current"
      >
        <span className="flex items-center gap-3 text-[#8a6a1c] dark:text-[#d4af57]" aria-hidden="true">
          <span className={`${RULE} bg-gradient-to-r`} />
          <span className="relative flex h-14 w-14 items-center justify-center">
            {/* Off-centre, like the rings of a real trunk. */}
            <svg
              viewBox="0 0 56 56"
              className="absolute inset-0 h-full w-full transition-transform duration-700 group-hover:rotate-45 motion-reduce:transform-none"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
            >
              <circle cx="28" cy="28" r="27" strokeWidth="0.6" opacity="0.3" strokeDasharray="70 5 40 4 45 6" />
              <circle cx="28.7" cy="27.4" r="23.4" strokeWidth="0.8" opacity="0.5" />
              <circle cx="27.5" cy="28.5" r="19.8" strokeWidth="1.1" opacity="0.85" />
            </svg>
            <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[#0a0908]">
              {/* Cream tree on its own dark disc, so it reads on light pages too. */}
              <Image src={tree} alt="" width={24} height={24} className="h-6 w-6 object-contain" />
            </span>
          </span>
          <span className={`${RULE} bg-gradient-to-l`} />
        </span>
        <span className="mt-3 font-mono text-[10px] uppercase tracking-[0.3em] text-gray-500 dark:text-white/55">
          Grown in
        </span>
        <span
          className="text-[21px] italic leading-7 text-gray-800 group-hover:underline group-hover:underline-offset-4 dark:text-[#faf6e8]"
          style={{ fontFamily: "var(--font-newsreader, Georgia), serif" }}
        >
          thinketh
        </span>
      </a>
    </footer>
  );
}
