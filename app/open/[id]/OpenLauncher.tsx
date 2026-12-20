"use client";

/**
 * Client half of the `/open/<uuid>` launcher (MCP-APPS-PLAN §1.1).
 *
 * What the person chose in Settings → Links & Desktop wins when signed in
 * (`openIn`); signed out, the launcher goes by what this browser remembers
 * (`resolveOpenIn`). Then:
 *
 * 1. Inside the desktop app already → go straight to the workspace.
 * 2. "Browser" → go straight there.
 * 3. "Ask each time" → show the two choices and do nothing until one is picked.
 * 4. Otherwise ("Desktop app") hand the link to the desktop app
 *    (`digitalgarden://open/<uuid>`).
 *    Leaving the page (window blur / hidden) means the app took it.
 *    - It worked before on this browser, or never did: if nothing happens, fall
 *      back to the web workspace on a timer.
 *    - First time ever: never auto-redirect — the browser may be showing its
 *      "Open Digital Garden?" prompt, and redirecting would yank the page away
 *      mid-decision. Show the two choices instead.
 *
 * There is always a button for the app as well: some browsers only allow a
 * custom scheme after a real click (the same pattern meeting links use).
 *
 * A signed-in visitor whose account doesn't hold the item (`inThisAccount ===
 * false`) is never auto-redirected to the workspace: they see why, and can still
 * try the app (which may be signed in to the right account).
 */

import { useEffect, useState } from "react";
import { desktopOpenLink, workspacePathFor } from "@/lib/domain/content/open-link";
import { resolveOpenIn, type OpenInPreference } from "@/lib/domain/content/open-link-preferences";

/** "browser" = never try the app from this browser (set by "Always open in the browser"). */
const PREFERENCE_KEY = "dg:open-links-in";
/** The last outcome on this browser: "desktop" | "browser". Absent = first time. */
const LAST_OUTCOME_KEY = "dg:open-links-last";

/** A cold app launch can take a couple of seconds to take focus. */
const WAIT_AFTER_DESKTOP_MS = 2500;
const WAIT_AFTER_BROWSER_MS = 1200;

type Phase = "trying" | "opened" | "choose";

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage blocked (private mode): the launcher just won't remember.
  }
}

/** Save the choice to the account too, so it holds on every browser and in the app. */
function rememberAccountChoice(openIn: OpenInPreference): void {
  // keepalive: the page navigates away on the same click, and a plain request
  // would be cancelled with it.
  void fetch("/api/user/settings", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ links: { openIn } }),
    keepalive: true,
  }).catch(() => {
    // Offline or signed out: this browser still remembers it.
  });
}

export function OpenLauncher({
  contentId,
  workspace,
  inThisAccount,
  openIn,
}: {
  contentId: string;
  /** The workspace (UUID) or `main` the link names; null when it names none (Main). */
  workspace: string | null;
  inThisAccount: boolean | null;
  /** The signed-in person's saved choice; null when signed out. */
  openIn: OpenInPreference | null;
}) {
  const asking = openIn === "ask";
  const [phase, setPhase] = useState<Phase>(asking ? "choose" : "trying");
  const workspaceHref = workspacePathFor(contentId, workspace);
  const appHref = desktopOpenLink(contentId, workspace);
  const wrongAccount = inThisAccount === false;

  useEffect(() => {
    const goToWorkspace = () => {
      if (!wrongAccount) window.location.replace(workspaceHref);
    };

    // 1. Already inside the desktop app: the workspace is right here.
    if ((window as Window & { dgNative?: unknown }).dgNative) {
      window.location.replace(workspaceHref);
      return;
    }

    // 2. "Ask each time": the choice screen is already showing; do nothing.
    if (asking) return;

    // 3. The person (or, signed out, this browser) asked never to try the app.
    const browserFlag = readStorage(PREFERENCE_KEY) === "browser" ? "browser" : null;
    if (resolveOpenIn(openIn, browserFlag) === "browser") {
      if (!wrongAccount) {
        goToWorkspace();
        return;
      }
      // Wrong account: stay, and show the choices with the reason.
      const showChoices = window.setTimeout(() => setPhase("choose"), 0);
      return () => window.clearTimeout(showChoices);
    }

    // 4. Hand off to the desktop app.
    const lastOutcome = readStorage(LAST_OUTCOME_KEY);
    let handedOff = false;
    const markOpened = () => {
      if (handedOff) return;
      handedOff = true;
      writeStorage(LAST_OUTCOME_KEY, "desktop");
      setPhase("opened");
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") markOpened();
    };
    window.addEventListener("blur", markOpened);
    document.addEventListener("visibilitychange", onVisibility);

    window.location.href = appHref;

    const timer = window.setTimeout(
      () => {
        if (handedOff) return;
        if (lastOutcome === null || wrongAccount) {
          setPhase("choose");
          return;
        }
        writeStorage(LAST_OUTCOME_KEY, "browser");
        goToWorkspace();
      },
      lastOutcome === "desktop" ? WAIT_AFTER_DESKTOP_MS : WAIT_AFTER_BROWSER_MS,
    );

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("blur", markOpened);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [appHref, workspaceHref, wrongAccount, asking, openIn]);

  const alwaysBrowser = () => {
    writeStorage(PREFERENCE_KEY, "browser");
    if (inThisAccount !== null) rememberAccountChoice("browser");
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
      <div className="w-full max-w-sm space-y-5 text-center">
        <h1 className="text-lg font-semibold">
          {phase === "opened"
            ? "Opened in Digital Garden"
            : asking
              ? "Open this in…"
              : "Opening in Digital Garden…"}
        </h1>

        {phase === "opened" ? (
          <p className="text-sm text-muted-foreground">You can close this tab.</p>
        ) : asking ? (
          <p className="text-sm text-muted-foreground">
            You chose to be asked each time. You can change this in Settings → Links &amp; Desktop.
          </p>
        ) : phase === "choose" ? (
          <p className="text-sm text-muted-foreground">
            If your browser asked whether to open Digital Garden, choose Open. If you don&apos;t have
            the app, open it here instead.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Handing this link to the Digital Garden app.</p>
        )}

        {wrongAccount ? (
          <p className="rounded-md border border-border px-3 py-2 text-sm text-muted-foreground">
            This item isn&apos;t in the account you&apos;re signed in to in this browser. The app may
            be signed in to the right one.
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          <a
            href={appHref}
            className="rounded-md bg-primary-fill px-4 py-2 text-sm font-medium text-primary-foreground"
          >
            Open in Digital Garden
          </a>
          <a href={workspaceHref} className="rounded-md border border-border px-4 py-2 text-sm">
            {wrongAccount ? "Open in this browser anyway" : "Open in this browser"}
          </a>
          <a
            href={workspaceHref}
            onClick={alwaysBrowser}
            className="text-xs text-muted-foreground underline-offset-2 hover:underline"
          >
            Always open garden links in this browser
          </a>
        </div>
      </div>
    </main>
  );
}
