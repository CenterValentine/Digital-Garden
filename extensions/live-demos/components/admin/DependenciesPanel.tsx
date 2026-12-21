"use client";

/**
 * Admin → Live Demos → Dependencies (LIVE-DEMOS-PLAN §16.3–16.4, L2e). The
 * only place a person approves or denies a demo package. Shows what the
 * decision needs: age, downloads, provenance, install scripts, OSV, the
 * look-alike warning, the requesting demo and the AI's reason.
 */

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Check, RotateCcw, ShieldCheck, ShieldX, Undo2 } from "lucide-react";
import { SEED_PACKAGES, SEED_SCOPES, type DependencyRequest, type PackageSignals } from "../../lib/deps";
import type { DependencyAdminState } from "../../server/deps";

type State = DependencyAdminState & { freshSignIn: boolean };

const SIGN_IN_AGAIN = "/api/auth/google?redirect=/admin/live-demos";

function ago(iso?: string): string {
  if (!iso) return "unknown";
  const days = (Date.now() - Date.parse(iso)) / 86_400_000;
  if (days < 1) return "today";
  if (days < 60) return `${Math.round(days)} days ago`;
  if (days < 730) return `${Math.round(days / 30)} months ago`;
  return `${(days / 365).toFixed(1)} years ago`;
}

function Signals({ s }: { s?: PackageSignals }) {
  if (!s) return <p className="text-xs text-muted-foreground">No registry data.</p>;
  if (!s.exists) return <p className="text-xs text-destructive">{s.error || "Not on the npm registry."}</p>;
  const item = "rounded bg-muted px-1.5 py-0.5";
  return (
    <div className="flex flex-wrap gap-1.5 text-xs">
      <span className={item}>first published {ago(s.firstPublished)}</span>
      <span className={item}>
        latest {s.latest} · {ago(s.latestPublished)}
      </span>
      <span className={item}>{s.weeklyDownloads === undefined ? "downloads unknown" : `${s.weeklyDownloads.toLocaleString()} / week`}</span>
      <span className={item}>{s.provenance ? "npm provenance ✓" : "no provenance"}</span>
      <span className={s.installScripts ? `${item} text-amber-600 dark:text-amber-400` : item}>{s.installScripts ? "runs install scripts" : "no install scripts"}</span>
      {s.deprecated && <span className={`${item} text-amber-600 dark:text-amber-400`}>deprecated</span>}
      {!s.advisoriesChecked && <span className={`${item} text-amber-600 dark:text-amber-400`}>OSV not checked</span>}
      {s.malicious.length > 0 && <span className={`${item} text-destructive`}>MALICIOUS: {s.malicious.join(", ")}</span>}
      {s.openHighOrCritical.length > 0 && <span className={`${item} text-destructive`}>open high/critical: {s.openHighOrCritical.join(", ")}</span>}
      {s.advisoriesChecked && !s.malicious.length && !s.openHighOrCritical.length && <span className={item}>no OSV flags</span>}
    </div>
  );
}

async function fetchDependencyState(): Promise<{ data?: State; error?: { message?: string } } | null> {
  const res = await fetch("/api/live-demos/dependencies", { cache: "no-store" });
  return (await res.json().catch(() => null)) as { data?: State; error?: { message?: string } } | null;
}

export function DependenciesPanel({ cardStyle }: { cardStyle: React.CSSProperties }) {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [denyReason, setDenyReason] = useState<Record<string, string>>({});
  const [scripts, setScripts] = useState<Record<string, boolean>>({});
  const [manual, setManual] = useState("");

  useEffect(() => {
    let cancelled = false;
    void fetchDependencyState().then((json) => {
      if (cancelled) return;
      if (json?.data) setState(json.data);
      else toast.error(json?.error?.message ?? "Couldn't load dependencies.");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function act(op: "approve" | "deny" | "revoke" | "undo-deny", name: string, extra: { reason?: string; installScripts?: boolean } = {}) {
    setBusy(true);
    const res = await fetch("/api/live-demos/dependencies", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op, name, ...extra }),
    });
    const json = (await res.json().catch(() => null)) as { data?: DependencyAdminState; error?: { code?: string; message?: string } } | null;
    setBusy(false);
    if (json?.data) {
      setState((prev) => (prev ? { ...prev, ...json.data } : null));
      toast.success({ approve: `${name} trusted`, deny: `${name} denied`, revoke: `${name} revoked`, "undo-deny": `Denial of ${name} undone` }[op]);
    } else if (json?.error?.code === "FRESH_SIGN_IN_REQUIRED") {
      setState((prev) => (prev ? { ...prev, freshSignIn: false } : prev));
      toast.error("Sign in again first — changes need a sign-in from the last 30 minutes.");
    } else toast.error(json?.error?.message ?? "Refused.");
  }

  const field = "h-8 rounded-md border border-border bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-primary/40";
  const button = "flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-muted disabled:opacity-50";

  if (!state) {
    return (
      <section id="dependencies" className="rounded-lg border border-black/10 p-6 dark:border-white/10" style={cardStyle}>
        <h2 className="text-base font-semibold">Dependencies</h2>
        <p className="mt-2 text-sm text-muted-foreground">Loading…</p>
      </section>
    );
  }

  const pending = state.requests.filter((r) => r.status === "pending");
  const decided = state.requests.filter((r) => r.status !== "pending").slice(0, 15);
  const allows = state.entries.filter((e) => e.kind === "allow");
  const denies = state.entries.filter((e) => e.kind === "deny");
  const locked = !state.freshSignIn || !state.keyConfigured || busy;

  return (
    <section id="dependencies" className="space-y-4 rounded-lg border border-black/10 p-6 dark:border-white/10" style={cardStyle}>
      <div>
        <h2 className="text-base font-semibold">Dependencies</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          npm packages demos may use. Built in: {SEED_PACKAGES.length} packages and {SEED_SCOPES.length} whole scopes (changed only in code). New versions wait 7 days; only listed packages run install scripts. The AI can ask; only you approve.
        </p>
      </div>

      {!state.keyConfigured && (
        <p className="flex items-start gap-2 rounded-md border border-destructive/40 p-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> DEMO_DEPS_SIGNING_KEY isn&apos;t set (32+ characters, in Vercel env). Until it is, only the built-in list applies and nothing can be approved.
        </p>
      )}
      {state.keyConfigured && state.failedClosed && (
        <p className="flex items-start gap-2 rounded-md border border-destructive/40 p-2 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> Entries failed their signature check ({state.rejected.join(", ")}): someone changed the database directly. Every approval is ignored until your next change, which drops the bad entries.
        </p>
      )}
      {!state.freshSignIn && (
        <p className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-sm">
          Changes need a sign-in from the last 30 minutes.
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- an API route that starts the Google sign-in redirect, not a page: <Link> would client-navigate it */}
          <a href={SIGN_IN_AGAIN} className="rounded-md border border-border px-2 py-0.5 hover:bg-muted">
            Sign in again
          </a>
        </p>
      )}

      <div className="space-y-2">
        <h3 className="text-sm font-medium">Waiting for you ({pending.length})</h3>
        {pending.length === 0 && <p className="text-sm text-muted-foreground">No requests.</p>}
        {pending.map((r: DependencyRequest) => (
          <div key={r.id} className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-baseline gap-2">
              <a className="font-mono text-sm font-medium hover:underline" href={`https://www.npmjs.com/package/${r.name}`} target="_blank" rel="noreferrer">
                {r.name}
              </a>
              <span className="text-xs text-muted-foreground">
                for {r.demos.map((d) => d.title).join(", ")} · {ago(r.at)}
              </span>
            </div>
            {r.signals?.lookAlike && (
              <p className="flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5" /> Close to the trusted &quot;{r.signals.lookAlike}&quot; — a look-alike is how a prompt injection gets a package in.
              </p>
            )}
            <p className="text-sm">&ldquo;{r.reason}&rdquo;</p>
            <Signals s={r.signals} />
            <div className="flex flex-wrap items-center gap-2">
              {r.signals?.installScripts && (
                <label className="flex items-center gap-1 text-xs">
                  <input type="checkbox" checked={!!scripts[r.name]} onChange={(e) => setScripts({ ...scripts, [r.name]: e.target.checked })} /> allow install scripts
                </label>
              )}
              <button type="button" className={button} disabled={locked} onClick={() => void act("approve", r.name, { installScripts: !!scripts[r.name] })}>
                <ShieldCheck className="h-3.5 w-3.5" /> Approve
              </button>
              <input className={`${field} h-7 w-56 text-xs`} placeholder="Reason (goes back to the AI)" value={denyReason[r.name] ?? ""} onChange={(e) => setDenyReason({ ...denyReason, [r.name]: e.target.value })} />
              <button type="button" className={button} disabled={locked || !(denyReason[r.name] ?? "").trim()} onClick={() => void act("deny", r.name, { reason: denyReason[r.name] })}>
                <ShieldX className="h-3.5 w-3.5" /> Deny
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="space-y-1">
        <h3 className="text-sm font-medium">Trusted beyond the built-in list ({allows.length})</h3>
        {allows.length === 0 && <p className="text-sm text-muted-foreground">None.</p>}
        {allows.map((e) => (
          <div key={e.name} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-mono">{e.name}</span>
            <span className="text-xs text-muted-foreground">
              {e.source === "auto" ? `auto-accepted (${e.autoClass === "types" ? "type declarations" : "metadata bar"})` : "approved"} {ago(e.at)}
              {e.installScripts ? " · install scripts allowed" : ""}
              {e.usedBy.length ? ` · used by ${e.usedBy.map((d) => d.title).join(", ")}` : ""}
            </span>
            <button type="button" className={`${button} ml-auto`} disabled={locked} onClick={() => void act("revoke", e.name)} title={e.usedBy.length ? "Their next publish is refused; live releases stay up until you unpublish them" : undefined}>
              {e.source === "auto" ? <Undo2 className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />} {e.source === "auto" ? "Undo" : "Revoke"}
            </button>
          </div>
        ))}
      </div>

      <div className="space-y-1">
        <h3 className="text-sm font-medium">Denied ({denies.length})</h3>
        {denies.length === 0 && <p className="text-sm text-muted-foreground">None beyond the built-in denials.</p>}
        {denies.map((e) => (
          <div key={e.name} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-mono">{e.name}</span>
            <span className="text-xs text-muted-foreground">
              {e.source === "auto" ? "auto (OSV malicious)" : "by you"} · {e.reason}
            </span>
            <button type="button" className={`${button} ml-auto`} disabled={locked} onClick={() => void act("undo-deny", e.name)}>
              <Undo2 className="h-3.5 w-3.5" /> Undo denial
            </button>
          </div>
        ))}
      </div>

      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const name = manual.trim();
          if (name) void act("approve", name).then(() => setManual(""));
        }}
      >
        <input className={`${field} w-64 font-mono`} placeholder="package or @scope/*" value={manual} onChange={(e) => setManual(e.target.value)} />
        <button type="submit" className={button} disabled={locked || !manual.trim()}>
          <Check className="h-3.5 w-3.5" /> Trust
        </button>
      </form>

      {decided.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Recent decisions ({decided.length})</summary>
          <ul className="mt-1 space-y-0.5 text-xs">
            {decided.map((r) => (
              <li key={r.id}>
                <span className="font-mono">{r.name}</span> — {r.status}
                {r.decisionReason ? ` (${r.decisionReason})` : ""} · {ago(r.decidedAt ?? r.at)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {state.audit.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Audit trail (latest {state.audit.length})</summary>
          <ul className="mt-1 space-y-0.5 font-mono text-xs">
            {state.audit.map((a, i) => (
              <li key={`${a.at}-${i}`}>
                {a.at.slice(0, 16).replace("T", " ")} {a.action} {a.name} {a.by === "auto" ? "(auto)" : ""}
                {a.reason ? ` — ${a.reason}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
