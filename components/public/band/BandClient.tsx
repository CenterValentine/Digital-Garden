"use client";

/**
 * What an author's own top band needs in the browser. The band is drawn by the
 * layout, which Next keeps across in-app links, so it is asked again when the
 * page changes (its trail and current-section mark are per page).
 */

import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { PublicThemeToggle } from "../PublicThemeToggle";

const never = () => () => {};

export function BandClient({ themeKey }: { themeKey: string | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    router.refresh();
  }, [pathname, router]);

  // Null on the server, so the button is only placed in the browser.
  const slot = useSyncExternalStore(
    never,
    () => document.querySelector(".pub-switch-slot"),
    () => null,
  );
  return slot && themeKey ? createPortal(<PublicThemeToggle storageKey={themeKey} />, slot) : null;
}
