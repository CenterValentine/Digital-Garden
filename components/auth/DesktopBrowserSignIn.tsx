"use client";

/**
 * "Sign in with your browser", shown only inside the desktop app.
 *
 * Passkeys can't complete in Electron's window (DESKTOP-APP-PLAN M0), so the
 * desktop app signs in through the default browser ("Link this Mac",
 * lib/domain/desktop/link.ts). This button asks the shell to start that flow.
 * Everywhere else it renders nothing, and the page behaves exactly as before.
 */

import { useState, useSyncExternalStore } from "react";
import { nativeShellHas, postToNativeShell } from "@/lib/native-shell/client";

// The shell's capabilities are fixed for the page's life, so nothing to subscribe to.
const noSubscription = () => () => {};

export function DesktopBrowserSignIn() {
  // Server snapshot is `false` (no shell during SSR); the client reads the real
  // value after hydration, with no mismatch.
  const available = useSyncExternalStore(
    noSubscription,
    () => nativeShellHas("browser-sign-in"),
    () => false
  );
  const [started, setStarted] = useState(false);

  if (!available) return null;

  return (
    <div className="space-y-3 rounded-md border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-400/30 dark:bg-indigo-500/10">
      <button
        type="button"
        onClick={() => {
          if (postToNativeShell({ type: "web:start-browser-sign-in" })) setStarted(true);
        }}
        className="flex w-full justify-center rounded-md bg-indigo-600 px-3 py-2 text-sm font-semibold text-white hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
      >
        Sign in with your browser
      </button>
      <p className="text-center text-xs text-gray-600 dark:text-gray-400">
        {started
          ? "Finish in your browser, then come back here."
          : "Recommended in the desktop app: passkeys and saved passwords work there."}
      </p>
    </div>
  );
}
