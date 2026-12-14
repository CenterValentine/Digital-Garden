/**
 * "Grown in thinketh" — the small credit at the foot of a free published site
 * (yourname.thinketh.is or thinketh.is/u/yourname). Who sees it is decided by
 * `showsThinkethColophon` (lib/domain/platform/site-brand.ts); custom domains
 * never do. Server component; follows the public page's light/dark theme.
 */
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";

export function ThinkethColophon() {
  return (
    <footer className="flex justify-center px-6 pb-10 pt-16">
      <a
        href="https://thinketh.is"
        className="group inline-flex items-center gap-2.5 rounded-full border border-black/10 px-4 py-2 font-mono text-[11px] uppercase tracking-[0.16em] text-gray-500 transition-colors hover:border-black/25 hover:text-gray-900 dark:border-white/10 dark:text-white/45 dark:hover:border-white/25 dark:hover:text-white"
      >
        <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[#0a0908]" aria-hidden="true">
          {/* Cream tree on its own dark badge, so it reads on light pages too. */}
          <Image src={tree} alt="" width={16} height={16} className="h-4 w-4 object-contain" />
        </span>
        Grown in thinketh
      </a>
    </footer>
  );
}
