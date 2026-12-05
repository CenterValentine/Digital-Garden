"use client";

import { useState } from "react";
import { toast } from "sonner";
import { getSurfaceStyles } from "@/lib/design/system";
import { Button } from "@/components/client/ui/button";
import type { EmailSendOutcome } from "@/lib/infrastructure/email/types";

interface TestEmailPanelProps {
  recipient: string;
  configured: boolean;
}

interface TestSendResponse {
  success: boolean;
  data?: { to: string; outcome: EmailSendOutcome };
  error?: { code?: string; message?: string } | string;
}

function errorMessage(body: TestSendResponse): string {
  if (typeof body.error === "string") return body.error;
  return body.error?.message ?? "The test send failed.";
}

export function TestEmailPanel({ recipient, configured }: TestEmailPanelProps) {
  const [sending, setSending] = useState(false);
  const [last, setLast] = useState<EmailSendOutcome | null>(null);
  const glass0 = getSurfaceStyles("glass-0");

  async function send() {
    setSending(true);
    try {
      const res = await fetch("/api/admin/email/test", { method: "POST" });
      const body = (await res.json()) as TestSendResponse;
      if (!body.success || !body.data) {
        toast.error(errorMessage(body));
        return;
      }
      const { outcome } = body.data;
      setLast(outcome);
      if (outcome.status === "sent") {
        toast.success(`Sent to ${body.data.to}. Check the inbox and the spam folder.`);
      } else if (outcome.status === "skipped") {
        toast.warning(outcome.reason ?? "Email is not configured here; nothing was sent.");
      } else {
        toast.error(outcome.reason ?? "The provider refused the message.");
      }
    } catch {
      toast.error("Could not reach the server.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className="border border-black/10 dark:border-white/10 rounded-lg p-6 space-y-4"
      style={{ background: glass0.background, backdropFilter: glass0.backdropFilter }}
    >
      <div>
        <h3 className="text-lg font-semibold">Send a test email</h3>
        <p className="text-sm text-muted-foreground mt-1">
          Goes to <span className="font-medium">{recipient}</span>. Limited to 5 per hour.
          {!configured && " Email is not configured in this environment, so the send will be skipped."}
        </p>
      </div>

      <Button onClick={send} disabled={sending}>
        {sending ? "Sending…" : "Send test email"}
      </Button>

      {last && (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Result</dt>
          <dd className="font-medium">{last.status}</dd>
          {last.messageId && (
            <>
              <dt className="text-muted-foreground">Message id</dt>
              <dd className="font-mono">{last.messageId}</dd>
            </>
          )}
          {last.failureKind && (
            <>
              <dt className="text-muted-foreground">Failure kind</dt>
              <dd>{last.failureKind}</dd>
            </>
          )}
          {last.providerCode && (
            <>
              <dt className="text-muted-foreground">Provider code</dt>
              <dd className="font-mono">{last.providerCode}</dd>
            </>
          )}
          {last.reason && (
            <>
              <dt className="text-muted-foreground">Reason</dt>
              <dd>{last.reason}</dd>
            </>
          )}
        </dl>
      )}
    </div>
  );
}
