/**
 * Layout for /desktop/* — pages the desktop app shows in its own windows
 * (quick capture, "Link this Mac", "Today's Note").
 *
 * Nested inside the root layout, so it can't drop the root NavBar itself. Like
 * the embed layout, it renders a marker element that globals.css matches with
 * `body:has(.desktop-shell-page)` to hide the site header and padding. Without
 * it the capture window (620×220) showed the site header around a sliver of
 * textarea (owner report, M2).
 */
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Digital Garden",
  robots: { index: false, follow: false },
};

export default function DesktopShellLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="desktop-shell-page"
      // overflow:auto so the taller pages (/desktop/link in a browser) still scroll.
      style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column", overflow: "auto", background: "var(--background)" }}
    >
      {children}
    </div>
  );
}
