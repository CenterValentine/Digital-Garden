/**
 * `/approve/<id>` — where a person decides something an AI asked for
 * (MCP-APPS-PLAN §3). Requires sign-in as the account the request is for
 * (`/approve/` is a protected prefix in proxy.ts); any other account, an
 * expired request and a made-up id all get the same plain answer, so the page
 * reveals nothing about which requests exist.
 *
 * Loading this page decides nothing: a chat app unfurling the link, or a
 * browser prefetching it, must never approve. The decision is a button.
 *
 * The AI wrote the request, so the sentence a person decides on is the
 * garden's (`summary`, `lines`: built from what the garden read), and the AI's
 * own reason is shown quoted and attributed.
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { openLinkPath } from "@/lib/domain/content/open-link";
import { readApproval } from "@/lib/domain/mcp/approvals";
import { APPROVAL_KIND_COPY, DECISION_REFUSAL_COPY, UNAVAILABLE_COPY, approvalStatus, isApprovalId } from "@/lib/domain/mcp/approvals-pure";
import { getCurrentSession } from "@/lib/infrastructure/auth";
import { ApproveForm } from "./ApproveForm";

export const metadata: Metadata = {
  title: "Approve a request",
  robots: { index: false, follow: false },
};

interface Params {
  params: Promise<{ id: string }>;
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground">
      <div className="w-full max-w-md space-y-5">{children}</div>
    </main>
  );
}

function Notice({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Shell>
      <h1 className="text-lg font-semibold">{title}</h1>
      {children ? <p className="text-sm text-muted-foreground">{children}</p> : null}
    </Shell>
  );
}

export default async function ApprovePage({ params }: Params) {
  const { id } = await params;
  if (!isApprovalId(id)) notFound();

  const session = await getCurrentSession();
  if (!session) {
    return (
      <Notice title="Sign in to continue">
        <a className="underline" href={`/sign-in?redirect=${encodeURIComponent(`/approve/${id}`)}`}>
          Sign in
        </a>{" "}
        to the account this request is for.
      </Notice>
    );
  }

  const record = await readApproval(id);
  // Someone else's request and no request at all are the same page.
  if (!record || record.userId !== session.user.id) return <Notice title="Not available">{UNAVAILABLE_COPY}</Notice>;

  const status = approvalStatus(record, new Date());
  if (status === "expired") return <Notice title="Expired">{DECISION_REFUSAL_COPY.expired}</Notice>;
  if (status === "approved") return <Notice title="Approved">You approved this. Tell the assistant, so it can carry on. You can close this tab.</Notice>;
  if (status === "declined") return <Notice title="Declined">You declined this. Nothing changed. You can close this tab.</Notice>;

  return (
    <Shell>
      <header className="space-y-1">
        <p className="text-xs uppercase tracking-wide text-muted-foreground">{record.client} is asking</p>
        <h1 className="text-lg font-semibold">{record.summary}?</h1>
      </header>

      {record.lines.length > 0 ? (
        <ul className="space-y-1 rounded-md border border-border px-3 py-2 text-sm">
          {record.lines.map((line, i) => (
            <li key={i}>{line}</li>
          ))}
        </ul>
      ) : null}

      {record.reason ? (
        <blockquote className="border-l-2 border-border pl-3 text-sm text-muted-foreground">
          “{record.reason}”
          <span className="block text-xs">— the reason {record.client} gave</span>
        </blockquote>
      ) : null}

      {record.openId ? (
        <p className="text-sm">
          <a className="underline" href={openLinkPath(record.openId)} target="_blank" rel="noopener noreferrer">
            Open it to look first
          </a>
        </p>
      ) : null}

      <p className="text-xs text-muted-foreground">
        The assistant wrote this request. The title and {APPROVAL_KIND_COPY[record.kind].things} above come from your garden; the reason is the assistant&apos;s own words. {APPROVAL_KIND_COPY[record.kind].undo}
      </p>

      <ApproveForm id={id} />
    </Shell>
  );
}
