"use client";

/**
 * The one-time question (owner, 2026-12-30): may Scribe add, edit, move and
 * rename without asking? Saved to the account, so it holds across sign-ins.
 * Until it is answered Scribe asks each time, so nothing waits on it.
 *
 * The server reads the answer from the database. What this component holds in
 * the browser only decides whether to show the question.
 */

import { useState } from "react";
import { cn } from "@/lib/core/utils";
import { useSettingsStore } from "@/state/settings-store";
import { PRIMARY_BUTTON, QUIET_BUTTON } from "./scribe-classes";
import styles from "./scribe.module.css";

export const CHANGES_WITHOUT_ASKING =
  "Adding, editing, moving and renaming happen right away. Scribe still asks every time before it deletes, sends anything outside your garden, changes code or automations, or hands work to another chat.";

export function ScribeConsent() {
  // Only once the server's settings have arrived: before that, "not asked yet"
  // can't be told from "not loaded yet".
  const loaded = useSettingsStore((s) => s.syncedThisSession);
  const answer = useSettingsStore((s) => s.ai?.scribe?.allowChanges);
  const setAISettings = useSettingsStore((s) => s.setAISettings);
  const [failed, setFailed] = useState(false);

  if (!loaded || (answer !== undefined && !failed)) return null;

  const choose = async (allowChanges: boolean) => {
    setFailed(false);
    await setAISettings({ scribe: { allowChanges } } as never);
    if (useSettingsStore.getState().error) setFailed(true);
  };

  return (
    <section aria-label="Scribe's permission" className="surface-sunken shrink-0 border-b border-hairline px-4 py-3 md:px-6">
      <p className={cn(styles.serif, "text-[19px] leading-snug text-ink-heading")}>May Scribe make changes without asking?</p>
      <p className="mt-1 max-w-[62ch] text-[13px] leading-5 text-ink-muted">{CHANGES_WITHOUT_ASKING} You can change this in Settings → AI.</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void choose(true)} className={PRIMARY_BUTTON}>
          Allow
        </button>
        <button type="button" onClick={() => void choose(false)} className={QUIET_BUTTON}>
          Ask me each time
        </button>
        {failed && (
          <p role="alert" className="text-xs text-ink">
            Couldn&apos;t save that. Scribe keeps asking until it does.
          </p>
        )}
      </div>
    </section>
  );
}
