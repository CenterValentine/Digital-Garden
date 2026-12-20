"use client";

import { useState } from "react";

type Phase = "idle" | "sending" | "approved" | "declined" | "error";

/** The two buttons. Nothing is decided by loading the page — only by a click here. */
export function ApproveForm({ id }: { id: string }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [message, setMessage] = useState("");

  async function decide(decision: "approve" | "decline") {
    if (phase === "sending") return;
    setPhase("sending");
    setMessage("");
    try {
      const res = await fetch(`/api/approvals/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const body = (await res.json().catch(() => null)) as { success?: boolean; error?: { message?: string } } | null;
      if (res.ok && body?.success) {
        setPhase(decision === "approve" ? "approved" : "declined");
        return;
      }
      setMessage(body?.error?.message ?? "Couldn't record your decision. Try again.");
      setPhase("error");
    } catch {
      setMessage("Couldn't reach your garden. Try again.");
      setPhase("error");
    }
  }

  if (phase === "approved") {
    return (
      <p className="rounded-md border border-border px-3 py-2 text-sm">
        Approved. Go back to your chat and tell the assistant you approved it, so it can carry on.
      </p>
    );
  }
  if (phase === "declined") {
    return <p className="rounded-md border border-border px-3 py-2 text-sm">Declined. Nothing will change.</p>;
  }

  const busy = phase === "sending";
  return (
    <div className="space-y-3">
      {phase === "error" ? (
        <p role="alert" className="rounded-md border border-border px-3 py-2 text-sm">
          {message}
        </p>
      ) : null}
      <div className="flex flex-col gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => decide("approve")}
          className="rounded-md bg-primary-fill px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
        >
          Approve
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => decide("decline")}
          className="rounded-md border border-border px-4 py-2 text-sm disabled:opacity-60"
        >
          Decline
        </button>
      </div>
    </div>
  );
}
