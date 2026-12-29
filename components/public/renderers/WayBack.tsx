import Link from "next/link";

/** Where an article sits, as addresses the visitor can follow from this page. */
export interface ItemPlace {
  /** The site's home: "/" on its own address, "/u/<site>" on the shared one. */
  home: string;
  /** The article's section, parents included. */
  section: string;
}

const LINK = "hover:text-black/70 dark:hover:text-white/60 transition-colors";

/** Home / Section, above an article. */
export function WayBack({ place, sectionTitle }: { place: ItemPlace; sectionTitle: string }) {
  return (
    <nav className="mb-8 text-xs text-black/45 dark:text-white/30">
      <Link href={place.home} className={LINK}>Home</Link>
      <span className="mx-1.5">/</span>
      <Link href={place.section} className={LINK}>{sectionTitle}</Link>
    </nav>
  );
}
