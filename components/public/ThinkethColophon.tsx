/**
 * "Grown in thinketh" — the small credit at the foot of a free published site
 * (yourname.thinketh.is or thinketh.is/u/yourname). Who sees it is decided by
 * `showsThinkethColophon` (lib/domain/platform/site-brand.ts) and the owner's
 * switch (`siteShowsCredit`); custom domains never do. Server component; follows the public page's light/dark theme.
 *
 * Set as a printer's colophon rather than a button, on one line: a rule, the tree
 * inside its growth rings, the name, a rule. Hover and focus effects live in the
 * CSS module.
 */
import Image from "next/image";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import styles from "./ThinkethColophon.module.css";

export function ThinkethColophon() {
  return (
    <footer className="flex justify-center overflow-hidden px-6 pb-5 pt-8">
      <a
        href="https://thinketh.is"
        className={`${styles.link} flex items-center gap-3 rounded-md px-3 py-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-current`}
      >
        <span className={`${styles.rule} ${styles.ruleLeft}`} aria-hidden="true" />
        <span className={styles.emblem} aria-hidden="true">
          <span className={styles.glow} />
          <span className={styles.ripple} />
          {/* Off-centre, like the rings of a real trunk. */}
          <svg viewBox="0 0 56 56" className={styles.rings} fill="none" stroke="currentColor" strokeLinecap="round">
            <circle className={`${styles.ring} ${styles.outer}`} cx="28" cy="28" r="27" strokeWidth="0.8" opacity="0.35" strokeDasharray="70 5 40 4 45 6" />
            <circle className={`${styles.ring} ${styles.middle} ${styles.grow}`} pathLength="1" cx="28.7" cy="27.4" r="23.4" strokeWidth="1" opacity="0.55" />
            <circle className={`${styles.ring} ${styles.grow}`} pathLength="1" cx="27.5" cy="28.5" r="19.8" strokeWidth="1.3" opacity="0.9" />
          </svg>
          <span className={styles.tree}>
            {/* Cream tree on its own dark disc, so it reads on light pages too. */}
            <Image src={tree} alt="" width={34} height={34} className="h-[34px] w-[34px] object-contain" />
          </span>
        </span>
        <span className="flex flex-col">
          <span className="font-mono text-[9px] uppercase leading-3 tracking-[0.3em] text-gray-500 dark:text-white/55">
            Grown in
          </span>
          <span
            className={`${styles.name} pr-1 text-[19px] italic leading-6`}
            style={{ fontFamily: "var(--font-newsreader, Georgia), serif" }}
          >
            thinketh
          </span>
        </span>
        <span className={`${styles.rule} ${styles.ruleRight}`} aria-hidden="true" />
      </a>
    </footer>
  );
}
