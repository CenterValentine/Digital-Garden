"use client";

/**
 * The app's default top bar, in the thinketh voice.
 *
 * The root layout mounts this once and hides it (`.notes-route-hides-default-nav`)
 * on every surface that draws its own chrome: the IDE, settings, admin, the
 * marketing site, sign-in, published and embedded pages. What is left is the
 * utility pages that live outside the IDE: the approve and open launchers, shared
 * links, the design-system and help pages. (`/inbox` is not one: it is a legacy
 * route that redirects into the IDE's Inbox view. The 404 page is not one either:
 * the public-route rule hides the bar there.) Nothing else imports it.
 *
 * Deliberately NOT the marketing nav: that one is always dark, product-specific
 * and scoped under `.thinketh`, a marker that also repaints the page and hides
 * this bar. This one follows the app's light/dark theme through its own tokens,
 * keeps the old bar's footprint exactly (`fixed`, 72px, z-100, so `<main>`'s
 * `pt-20` still clears it), and keeps its links, session fetch and sign-out
 * unchanged. Only the markup and styling are new.
 */

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import tree from "@/public/images/thinketh/logo-tree-night-cut.png";
import type { SessionData } from "@/lib/infrastructure/auth/types";
import { publishSignedOut } from "@/lib/infrastructure/auth/client-session-events";
import { forgetAccountBrowserState } from "@/state/account-browser-state";
import { clientLogger } from "@/lib/core/logger/client";
import "./navbar.css";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/about", label: "About" },
  { href: "/content", label: "Content" },
  { href: "/contact", label: "Contact" },
] as const;

export default function NavBar() {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const [session, setSession] = useState<SessionData | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Fetch session on mount
    fetch("/api/auth/session")
      .then((res) => res.json())
      .then((data: { success: boolean; data: SessionData | null }) => {
        if (data.success && data.data) {
          setSession(data.data);
        }
        setIsLoading(false);
      })
      .catch(() => {
        setIsLoading(false);
      });
  }, []);

  const handleSignOut = async () => {
    try {
      await fetch("/api/auth/sign-out", { method: "POST" });
      setSession(null);
      forgetAccountBrowserState();
      publishSignedOut("manual");
      router.push("/");
      router.refresh();
    } catch (error) {
      clientLogger.error({
        layer: "ui",
        event: "sign_out:caught",
        summary: "sign-out handler failed (NavBar)",
        error,
      });
    }
  };

  return (
    <nav aria-label="Main" className="th-bar fixed top-0 left-0 right-0 z-[100] h-[72px]">
      {/* No aria-label here: WCAG 2.5.3 (Label in Name) wants the accessible name to contain the
          visible text, and the text itself ("thinketh", plus the tagline when it shows) is the
          name. An aria-label that dropped the tagline made axe's label-content-name-mismatch
          rise in the color census. */}
      <Link href="/" className="th-bar-brand">
        <Image src={tree} alt="" aria-hidden="true" width={44} height={44} className="th-bar-mark" priority />
        <span className="th-bar-name">
          <span className="th-bar-word">thinketh</span>
          <span className="th-bar-tag">Digital knowledge garden</span>
        </span>
      </Link>

      <div className="th-bar-links">
        {LINKS.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            className="th-bar-link"
            aria-current={(href === "/" ? pathname === "/" : pathname.startsWith(href)) ? "page" : undefined}
          >
            {label}
          </Link>
        ))}
      </div>

      <div className="th-bar-auth">
        {isLoading ? (
          // Holds the auth control's width so nothing shifts when the session arrives.
          <span className="th-bar-auth-hold" aria-hidden="true" />
        ) : session ? (
          <>
            <span className="th-bar-user">{session.user.username}</span>
            <button type="button" className="th-bar-quiet" onClick={handleSignOut}>
              Sign out
            </button>
          </>
        ) : (
          <Link href="/sign-in" className="th-bar-cta">
            Sign in
          </Link>
        )}
      </div>
    </nav>
  );
}
