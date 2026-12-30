"use client";

/**
 * ScribeSetupCard (SCRIBE-PLAN P6) — shown in place of the chat when the
 * user has no Vercel AI Gateway connection. Scribe never falls back to
 * another key (D7), so the only way forward is the connections page.
 */

import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { useScribeStore } from "@/state/scribe-store";
import { ScribeFlourish } from "./ScribeFlourish";
import { ScribeIcon } from "./ScribeIcon";
import styles from "./scribe.module.css";
import { BRAND_ICON, PRIMARY_BUTTON } from "./scribe-classes";

export const AI_CONNECTIONS_SETTINGS_HREF = "/settings/ai/connections";

export function ScribeSetupCard() {
  const closeSheet = useScribeStore((s) => s.closeSheet);
  return (
    <div className="flex h-full flex-col items-center justify-center p-8 text-center">
      <ScribeIcon className={`h-12 w-12 ${BRAND_ICON}`} />
      <ScribeFlourish size="title" className={`mb-4 mt-2 ${BRAND_ICON}`} />
      <h2 className={`${styles.serif} text-2xl text-ink-heading`}>
        Scribe needs a Vercel AI Gateway connection
      </h2>
      <p className="mt-2 max-w-md text-sm text-ink-muted">
        Scribe uses reasoning models through your own gateway connection.
        Add one, or finish setting it up, then come back here.
      </p>
      <Link
        href={AI_CONNECTIONS_SETTINGS_HREF}
        onClick={closeSheet}
        className={`mt-5 ${PRIMARY_BUTTON}`}
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Open AI connections
      </Link>
    </div>
  );
}
