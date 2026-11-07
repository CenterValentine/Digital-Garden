"use client";

/**
 * ScribeSetupCard (SCRIBE-PLAN P6) — shown in place of the chat when the
 * user has no Vercel AI Gateway connection. Scribe never falls back to
 * another key (D7), so the only way forward is the connections page.
 */

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { useScribeStore } from "@/state/scribe-store";
import { ScribeIcon } from "./ScribeIcon";

export const AI_CONNECTIONS_SETTINGS_HREF = "/settings/ai/connections";

export function ScribeSetupCard() {
  const closeSheet = useScribeStore((s) => s.closeSheet);
  return (
    <div className="flex h-full flex-col items-center justify-center p-8 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-gold-primary/30 bg-gold-primary/10">
        <ScribeIcon className="h-6 w-6 text-gold-primary" />
      </div>
      <h2 className="text-base font-semibold text-gray-800 dark:text-gray-100">
        Scribe needs a Vercel AI Gateway connection
      </h2>
      <p className="mt-2 max-w-md text-sm text-gray-600 dark:text-gray-400">
        Scribe runs on reasoning models through your Vercel AI Gateway
        connection. Add one (or finish setting it up) and the Quick / Standard
        / Deep ladder appears here.
      </p>
      <Link
        href={AI_CONNECTIONS_SETTINGS_HREF}
        onClick={closeSheet}
        className="mt-5 inline-flex items-center gap-1.5 rounded-md border border-gold-primary/40 bg-gold-primary/10 px-3 py-1.5 text-sm font-medium text-gold-primary transition-colors hover:bg-gold-primary/20"
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Open AI connections
      </Link>
    </div>
  );
}
