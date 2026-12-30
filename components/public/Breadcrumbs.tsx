import Link from "next/link";
import type { Crumb } from "@/lib/domain/publishing/site-nav";

export function Breadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  if (crumbs.length === 0) return null;
  return (
    <nav aria-label="Breadcrumb" className="pub-crumbs">
      <ol>
        {crumbs.map((crumb) => (
          <li key={crumb.href ?? crumb.label}>
            {crumb.href ? (
              <Link href={crumb.href}>{crumb.label}</Link>
            ) : (
              <span aria-current="page" className="text-(--pub-muted)">{crumb.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
