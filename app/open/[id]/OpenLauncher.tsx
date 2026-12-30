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
 *    Blur / hidden only means the page is AWAY: the app took the link, but so
 *    does the browser's own "Open Digital Garden?" prompt and a plain tab
 *    switch, and from inside the page they look the same. So leaving claims
 *    nothing. The page is judged when it comes BACK after a real absence
 *    (`MIN_AWAY_MS`): that is the person returning from the app, and only then
 *    does it say "Opened", remember "desktop", and start the close countdown
 *    (#415). A return that was too quick to be a handoff is a flick or a
 *    dismissed prompt, and falls through to the fallback below.
 *    - It worked before on this browser, or never did: if nothing happens, fall
 *      back to the web workspace on a timer. The timer holds while the page is
 *      away, so a handoff in progress is never redirected into the browser too.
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

/**
 * How long the page must be away before coming back counts as "the app took it".
 * A tab flick or a dismissed prompt returns faster than a person can reach the
 * app; reading the prompt and then answering it does not, which is why this
 * stays a heuristic (the page cannot see the handoff) and is why the close below
 * is visible and cancellable.
 */
const MIN_AWAY_MS = 800;
/** Seconds the person has to keep the tab before it closes itself. */
const CLOSE_AFTER_S = 5;
/** After `window.close()`, how long to wait before concluding the browser refused. */
const CLOSE_REFUSED_AFTER_MS = 300;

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
  /** Seconds until the tab closes itself; null = not closing (never armed, kept, or refused). */
  const [closing, setClosing] = useState<number | null>(null);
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
    // When the page lost focus or visibility, or null while it is here.
    let awaySince: number | null = null;
    // The wait ran out while the page was away, so the fallback is still owed.
    let fallbackHeld = false;
    let choiceShown = false;

    const fallback = () => {
      if (lastOutcome === null || wrongAccount) {
        choiceShown = true;
        setPhase("choose");
        return;
      }
      writeStorage(LAST_OUTCOME_KEY, "browser");
      goToWorkspace();
    };
    const leave = () => {
      if (awaySince === null) awaySince = Date.now();
    };
    const arrive = () => {
      if (awaySince === null || handedOff) return;
      const awayMs = Date.now() - awaySince;
      awaySince = null;
      if (awayMs < MIN_AWAY_MS) {
        // A flick, or a prompt that was dismissed: not a handoff.
        if (fallbackHeld) {
          fallbackHeld = false;
          fallback();
        }
        return;
      }
      handedOff = true;
      writeStorage(LAST_OUTCOME_KEY, "desktop");
      setPhase("opened");
      // Close only where a handoff has already been seen to work (a first-time browser may just have
      // dismissed its prompt), and never a tab that is asking the person something.
      if (lastOutcome === "desktop" && !choiceShown && !wrongAccount) setClosing(CLOSE_AFTER_S);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") leave();
      else arrive();
    };
    window.addEventListener("blur", leave);
    window.addEventListener("focus", arrive);
    document.addEventListener("visibilitychange", onVisibility);

    window.location.href = appHref;

    const timer = window.setTimeout(
      () => {
        if (handedOff) return;
        if (awaySince !== null) {
          // The page is away: the app may have the link. Wait to see whether it comes back.
          fallbackHeld = true;
          return;
        }
        fallback();
      },
      lastOutcome === "desktop" ? WAIT_AFTER_DESKTOP_MS : WAIT_AFTER_BROWSER_MS,
    );

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", arrive);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [appHref, workspaceHref, wrongAccount, asking, openIn]);

  // The close countdown. `window.close()` is only honoured for a tab a script opened, and a
  // tab an assistant opened usually is not: when the tab is still here after the call, the
  // browser refused, and the page falls back to the plain "You can close this tab." message.
  useEffect(() => {
    if (closing === null) return;
    const next =
      closing > 0
        ? window.setTimeout(() => setClosing(closing - 1), 1000)
        : window.setTimeout(() => setClosing(null), CLOSE_REFUSED_AFTER_MS);
    if (closing === 0) window.close();
    return () => window.clearTimeout(next);
  }, [closing]);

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
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">You can close this tab.</p>
            {closing !== null ? (
              <div className="space-y-2">
                {/* The live region holds fixed words; the number is visual only, so a screen
                    reader hears this once, not every second. */}
                <p role="status" className="text-sm text-muted-foreground">
                  This tab will close itself{" "}
                  <span aria-hidden="true">{closing > 0 ? `in ${closing}s` : "now"}</span>.
                </p>
                <button
                  type="button"
                  onClick={() => setClosing(null)}
                  className="rounded-md border border-border px-3 py-1.5 text-sm"
                >
                  Keep this tab open
                </button>
              </div>
            ) : null}
          </div>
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
