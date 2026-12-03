"use client";

/**
 * Settings → Account → Email. Shows the address, whether it's confirmed, and
 * a pending change. A change only takes effect once the NEW address clicks
 * its link (lib/domain/account-mail/email-change.ts), so the account is never
 * left on an address nobody has proven they read.
 */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { SettingSection } from "@/components/settings/ui";

interface EmailState {
  email: string;
  verified: boolean;
  hasPassword: boolean;
  pendingEmail: string | null;
  pendingExpiresAt: string | null;
}

const LINK_RESULT_MESSAGES: Record<string, { ok: boolean; text: string }> = {
  "1": { ok: true, text: "Email changed. Your new address is confirmed." },
  invalid: { ok: false, text: "That confirmation link didn't work. It may have expired or already been used." },
  taken: { ok: false, text: "Another account started using that address, so the change was not made." },
};

function readAndClearLinkResult(): string | null {
  const url = new URL(window.location.href);
  const value = url.searchParams.get("email_changed");
  if (!value) return null;
  url.searchParams.delete("email_changed");
  window.history.replaceState(window.history.state, "", url.toString());
  return value;
}

const input =
  "w-full rounded-md border border-black/10 bg-white px-3 py-2 text-sm dark:border-white/15 dark:bg-black/30";
const primaryButton =
  "rounded-md bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-50";
const quietButton =
  "rounded-md border border-black/10 px-3 py-1.5 text-sm hover:bg-black/5 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/10";

export function AccountEmailSection() {
  const [state, setState] = useState<EmailState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/account/email", { credentials: "include" });
      const body = (await res.json()) as { success?: boolean; data?: EmailState; error?: { message?: string } };
      if (body.success && body.data) {
        setState(body.data);
        setLoadError(null);
      } else {
        setLoadError(body.error?.message ?? "Could not load your email settings.");
      }
    } catch {
      setLoadError("Could not reach the server.");
    }
  }, []);

  useEffect(() => {
    const result = readAndClearLinkResult();
    const message = result ? LINK_RESULT_MESSAGES[result] : undefined;
    if (message) {
      if (message.ok) toast.success(message.text);
      else toast.error(message.text);
    }
    void load();
  }, [load]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      const res = await fetch("/api/account/email", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newEmail, currentPassword: password }),
      });
      const body = (await res.json()) as { success?: boolean; data?: { pendingEmail?: string }; error?: { message?: string } };
      if (!body.success) {
        setFormError(body.error?.message ?? "Could not start the change.");
        return;
      }
      toast.success(`Confirmation sent to ${body.data?.pendingEmail ?? newEmail}.`);
      setEditing(false);
      setNewEmail("");
      setPassword("");
      await load();
    } catch {
      setFormError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  };

  const cancelPending = async () => {
    setBusy(true);
    try {
      await fetch("/api/account/email", { method: "DELETE", credentials: "include" });
      toast.success("Email change cancelled.");
      await load();
    } finally {
      setBusy(false);
    }
  };

  const resendVerification = async () => {
    setBusy(true);
    try {
      const res = await fetch("/api/auth/verify-email/send", { method: "POST", credentials: "include" });
      const body = (await res.json()) as { success?: boolean; data?: { reason?: string }; error?: { message?: string } };
      if (body.success) toast.success("Sent. Check your inbox and spam folder.");
      else toast.error(body.error?.message ?? body.data?.reason ?? "Could not send the email.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingSection
      title="Email"
      description="Where Digital Garden sends sign-in alerts, password resets and the notifications you turn on."
    >
      {loadError && <p className="text-sm text-red-600 dark:text-red-400">{loadError}</p>}
      {!state && !loadError && <p className="text-sm text-muted-foreground">Loading…</p>}

      {state && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium">{state.email}</span>
            {state.verified ? (
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-300">
                confirmed
              </span>
            ) : (
              <>
                <span className="rounded bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">
                  not confirmed
                </span>
                <button type="button" className={quietButton} disabled={busy} onClick={resendVerification}>
                  Resend confirmation
                </button>
              </>
            )}
          </div>

          {state.pendingEmail && (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
              <p>
                Waiting for <span className="font-medium">{state.pendingEmail}</span> to confirm. Your account
                keeps using {state.email} until the link in that inbox is clicked.
              </p>
              <button type="button" className={`${quietButton} mt-2`} disabled={busy} onClick={cancelPending}>
                Cancel change
              </button>
            </div>
          )}

          {!editing ? (
            <button type="button" className={quietButton} onClick={() => setEditing(true)}>
              Change email
            </button>
          ) : (
            <form onSubmit={submit} className="max-w-sm space-y-3">
              <label className="block space-y-1 text-sm">
                <span>New email</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className={input}
                />
              </label>
              {state.hasPassword && (
                <label className="block space-y-1 text-sm">
                  <span>Current password</span>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={input}
                  />
                </label>
              )}
              <p className="text-xs text-muted-foreground">
                We&apos;ll email a link to the new address. Nothing changes until you click it.
              </p>
              {formError && <p className="text-sm text-red-600 dark:text-red-400">{formError}</p>}
              <div className="flex gap-2">
                <button type="submit" className={primaryButton} disabled={busy}>
                  {busy ? "Sending…" : "Send confirmation"}
                </button>
                <button
                  type="button"
                  className={quietButton}
                  disabled={busy}
                  onClick={() => {
                    setEditing(false);
                    setFormError(null);
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </SettingSection>
  );
}
