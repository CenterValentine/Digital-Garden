"use client";

/**
 * "Today's Note" from the desktop app's menu bar item: resolve (or create)
 * today's daily note in the device's local time, then open it in the workspace.
 * Uses the same resolver as the daily-notes extension, so the note, folder and
 * template are exactly what the in-app "Today" action produces.
 */

import { useEffect, useState } from "react";
import { localDateTime } from "@/lib/domain/desktop/capture";

export default function OpenTodayPage() {
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch("/api/periodic-notes/resolve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "daily", localDateTime: localDateTime(new Date()) }),
        });
        if (response.status === 401) {
          window.location.replace("/sign-in?redirect=%2Fdesktop%2Ftoday");
          return;
        }
        const body = (await response.json().catch(() => null)) as
          | { success: true; data: { id: string } }
          | { success: false; error?: { message?: string } }
          | null;
        if (cancelled) return;
        if (!response.ok || !body?.success) {
          setError((body && "error" in body && body.error?.message) || "Couldn't open today's note.");
          return;
        }
        window.location.replace(`/content?content=${encodeURIComponent(body.data.id)}`);
      } catch {
        if (!cancelled) setError("Couldn't reach Digital Garden. Check your connection.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 text-sm text-muted-foreground">
      {error ?? "Opening today's note…"}
    </main>
  );
}
