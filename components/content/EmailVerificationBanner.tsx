"use client";

/**
 * Bottom-left card for unverified accounts: "Confirm your email" + resend.
 * Also reports the result of clicking the verification link
 * (?email_verified=1 | invalid), then removes the parameter from the URL.
 *
 * Unverified accounts still work — they only trigger no outbound email
 * (OUTBOUND-EMAIL-PLAN.md), which is what the card says.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { useCurrentUser } from "@/components/common/use-current-user";

type LinkResult = "verified" | "invalid" | null;

function readAndClearLinkResult(): LinkResult {
  if (typeof window === "undefined") return null;
  const url = new URL(window.location.href);
  const value = url.searchParams.get("email_verified");
  if (!value) return null;
  url.searchParams.delete("email_verified");
  window.history.replaceState(window.history.state, "", url.toString());
  return value === "1" ? "verified" : "invalid";
}

const DISMISS_KEY = "dg:email-verify-banner-dismissed";

export function EmailVerificationBanner() {
  const user = useCurrentUser();
  const [linkResult, setLinkResult] = useState<LinkResult>(null);
  const [dismissed, setDismissed] = useState(false);
  const [sendState, setSendState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [sendMessage, setSendMessage] = useState<string | null>(null);

  useEffect(() => {
    const result = readAndClearLinkResult();
    let wasDismissed = false;
    try {
      wasDismissed = sessionStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      // storage blocked — show the card
    }
    // One mount-time read of URL + session storage (client-only values).
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only state read once on mount
    setLinkResult(result);
    setDismissed(wasDismissed);
    if (result === "verified") {
      const timer = window.setTimeout(() => setLinkResult(null), 6000);
      return () => window.clearTimeout(timer);
    }
  }, []);

  const resend = async () => {
    setSendState("sending");
    try {
      const res = await fetch("/api/auth/verify-email/send", { method: "POST" });
      const body = (await res.json()) as { success?: boolean; data?: { status?: string; reason?: string }; error?: { message?: string } };
      if (body.success) {
        setSendState("sent");
        setSendMessage("Sent — check your inbox and spam folder.");
      } else {
        setSendState("error");
        setSendMessage(body.error?.message ?? body.data?.reason ?? "Could not send the email.");
      }
    } catch {
      setSendState("error");
      setSendMessage("Could not reach the server.");
    }
  };

  const dismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignore
    }
  };

  // bottom-14 clears the IDE status bar (and Next's dev badge in development).
  const card = "fixed bottom-14 left-4 z-[90] max-w-sm rounded-lg border p-4 text-sm shadow-lg backdrop-blur";

  if (linkResult === "verified") {
    return (
      <div role="status" className={`${card} border-emerald-500/40 bg-emerald-50/95 text-emerald-900 dark:bg-emerald-950/90 dark:text-emerald-100`}>
        Email confirmed. Thanks!
      </div>
    );
  }

  if (!user || user.emailVerified || dismissed) {
    if (linkResult !== "invalid") return null;
  }

  return (
    <div role="status" className={`${card} border-amber-500/40 bg-amber-50/95 text-amber-950 dark:bg-zinc-900/95 dark:text-amber-100`}>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="font-semibold">
            {linkResult === "invalid" ? "That confirmation link didn't work" : "Confirm your email"}
          </div>
          <p className="text-xs opacity-80">
            {linkResult === "invalid"
              ? "It may have expired or already been used. Send a new one below."
              : "Until you do, Digital Garden won't send you notification emails or let you invite people by email."}
          </p>
        </div>
        <button type="button" onClick={dismiss} aria-label="Dismiss" className="opacity-60 hover:opacity-100">
          ×
        </button>
      </div>
      {user && !user.emailVerified && (
        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={resend}
            disabled={sendState === "sending" || sendState === "sent"}
            className="rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-60"
          >
            {sendState === "sending" ? "Sending…" : "Resend email"}
          </button>
          {sendMessage ? (
            <span className="text-xs opacity-80">{sendMessage}</span>
          ) : (
            <Link href="/settings/account" className="text-xs underline opacity-80 hover:opacity-100">
              Wrong address?
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
