"use client";

/** The band's links, with the section the visitor is in marked. */
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SiteLink } from "@/lib/domain/publishing/site-nav";

export function SiteLinks({ links }: { links: SiteLink[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Sections" className="pub-links">
      {links.map((link) => {
        const here = pathname === link.href;
        const inside = !here && pathname.startsWith(`${link.href}/`);
        return (
          <Link key={link.href} href={link.href} aria-current={here ? "page" : inside ? "location" : undefined}>
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
