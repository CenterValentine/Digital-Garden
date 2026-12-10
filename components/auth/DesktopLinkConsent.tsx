"use client";

/**
 * Confirmation card for "Link this Mac" (app/desktop/link/page.tsx).
 *
 * Linking is an explicit click, never automatic on page load: the link gives a
 * Mac a full session plus Finder sync, so a crafted link that merely LOADS this
 * page must not be enough. On confirm, the server mints the single-use code and
 * we send the browser to the app's loopback listener, which answers with its
 * own "you're signed in" page.
 */

import { useState } from "react";
import { Laptop, Loader2 } from "lucide-react";
import { Button } from "@/components/client/ui/button";
import type { DesktopLinkRequest } from "@/lib/domain/desktop/link";

type Phase = "idle" | "linking" | "handed-off" | "cancelled";

export function DesktopLinkConsent({
  request,
  signedInAs,
}: {
  request: DesktopLinkRequest;
  signedInAs: string;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);

  async function link() {
    setPhase("linking");
    setError(null);
    try {
      const response = await fetch("/api/auth/desktop/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge: request.challenge,
          state: request.state,
          port: request.port,
          device: request.deviceName,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { redirectUrl?: string; message?: string };
      if (!response.ok || !data.redirectUrl) {
        setError(data.message ?? "Linking failed. Start again from the Digital Garden app.");
        setPhase("idle");
        return;
      }
      setPhase("handed-off");
      window.location.assign(data.redirectUrl);
    } catch {
      setError("Couldn't reach Digital Garden. Check your connection and try again.");
      setPhase("idle");
    }
  }

  if (phase === "cancelled") {
    return (
      <div className="space-y-2">
        <h1 className="text-lg font-semibold">Not linked</h1>
        <p className="text-sm text-muted-foreground">Nothing was shared with {request.deviceName}. You can close this tab.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <Laptop className="mt-0.5 h-6 w-6 shrink-0 text-muted-foreground" aria-hidden />
        <div className="space-y-1">
          <h1 className="text-lg font-semibold">Link {request.deviceName} to Digital Garden?</h1>
          <p className="text-sm text-muted-foreground">
            The Digital Garden app on {request.deviceName} will be signed in as <strong>{signedInAs}</strong>.
          </p>
        </div>
      </div>

      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>Your workspace opens in the app&apos;s window.</li>
        <li>Finder can sync your whole garden as <strong>My Garden</strong>.</li>
      </ul>

      <p className="text-xs text-muted-foreground">
        Only continue if you just chose &ldquo;Sign in with your browser&rdquo; in the app. To unlink later,
        sign out in the app and revoke its Finder token in Settings → MCP.
      </p>

      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => setPhase("cancelled")} disabled={phase !== "idle"}>
          Cancel
        </Button>
        <Button type="button" onClick={link} disabled={phase !== "idle"}>
          {phase !== "idle" && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          {phase === "handed-off" ? "Opening Digital Garden…" : "Link this Mac"}
        </Button>
      </div>
    </div>
  );
}
