import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import "./thinketh.css";
import "./auth.css";

/**
 * The thinketh frame for the account pages (sign-in today). Presentation only:
 * the page inside keeps its own handlers, fields and redirects.
 *
 * The `.thinketh` root hides the app NavBar (thinketh.css `body:has(.thinketh)`),
 * so the frame draws a slim header of its own: the nav's tree + wordmark,
 * linking to "/" on whichever host served the page, so a reader on a personal
 * domain goes back to that site, not to thinketh.is.
 */
export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="thinketh th-auth">
      <header className="th-auth-head">
        <Link href="/" aria-label="Home" className="th-nav-logo">
          <span aria-hidden="true" className="th-nav-line" />
          <Image src={tree} alt="" aria-hidden="true" className="th-nav-tree" width={78} height={78} priority />
          <span className="th-nav-name">
            <span className="th-wordmark">thinketh</span>
            <span className="th-tagline">Digital knowledge garden</span>
          </span>
        </Link>
      </header>
      <div className="th-auth-main">{children}</div>
      {/* No Privacy/Terms links: those pages live only on the platform host,
          and this frame also serves personal domains, where they'd 404. */}
      <footer className="th-auth-foot">thinketh — © 2026</footer>
    </div>
  );
}
