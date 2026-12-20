"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw, Upload } from "lucide-react";
import type {
  HighlightImportSummary,
  ReaderConnectionDto,
  ReaderConnectionProvider,
} from "@/lib/domain/reader/types";
import { readerApi } from "../lib/api";
import { researchApi } from "../lib/research-api";

type ProviderGroup = "Books" | "Research libraries" | "Research source keys";
const GROUPS: ProviderGroup[] = ["Books", "Research libraries", "Research source keys"];

const PROVIDERS: Record<
  ReaderConnectionProvider,
  { label: string; description: string; tokenHelp: string; tokenUrl: string; group: ProviderGroup }
> = {
  readwise: {
    label: "Readwise",
    description:
      "Imports the highlights you already have in Readwise — Kindle, Apple Books, Kobo and more. Requires a Readwise subscription.",
    tokenHelp: "Access token from readwise.io/access_token",
    tokenUrl: "https://readwise.io/access_token",
    group: "Books",
  },
  hardcover: {
    label: "Hardcover",
    description:
      "Mirrors your reading status (want to read / reading / finished) to Hardcover, the open Goodreads alternative.",
    tokenHelp: "API token from hardcover.app/account/api",
    tokenUrl: "https://hardcover.app/account/api",
    group: "Books",
  },
  "google-books": {
    label: "Google Books",
    description:
      "Optional API key — raises Google Books search limits. Search works without one.",
    tokenHelp: "API key from Google Cloud Console (Books API enabled)",
    tokenUrl: "https://console.cloud.google.com/apis/library/books.googleapis.com",
    group: "Books",
  },
  zotero: {
    label: "Zotero",
    description:
      "Your Zotero library, kept as the source of truth: collections become folders under “Zotero”, papers become Works, and your PDF annotations show (read-only). Tick “Allow write access” too if you want “Save to Zotero”.",
    tokenHelp: "API key from zotero.org/settings/keys",
    tokenUrl: "https://www.zotero.org/settings/keys/new",
    group: "Research libraries",
  },
  hypothesis: {
    label: "Hypothesis",
    description:
      "Your Hypothesis web and PDF annotations. They land on the papers you've saved (re-found by their quoted text); the rest become “… — Hypothesis” notes.",
    tokenHelp: "Developer token from hypothes.is/account/developer",
    tokenUrl: "https://hypothes.is/account/developer",
    group: "Research libraries",
  },
  "semantic-scholar": {
    label: "Semantic Scholar",
    description: "Optional. Your own key gets its own rate limit instead of the busy shared pool (TLDRs, citations, recommendations).",
    tokenHelp: "API key (request one from Semantic Scholar)",
    tokenUrl: "https://www.semanticscholar.org/product/api#api-key-form",
    group: "Research source keys",
  },
  openalex: {
    label: "OpenAlex",
    description: "Optional. A free key carries its own daily allowance.",
    tokenHelp: "API key from openalex.org",
    tokenUrl: "https://openalex.org/settings/api",
    group: "Research source keys",
  },
  pubmed: {
    label: "PubMed (NCBI)",
    description: "Optional. Raises PubMed's limit from 3 to 10 requests a second.",
    tokenHelp: "NCBI API key from your NCBI account settings",
    tokenUrl: "https://account.ncbi.nlm.nih.gov/settings/",
    group: "Research source keys",
  },
  courtlistener: {
    label: "CourtListener",
    description: "Optional. Case search works without one; a free token raises the limit and lets you read court opinions here.",
    tokenHelp: "API token from courtlistener.com/profile/api/",
    tokenUrl: "https://www.courtlistener.com/profile/api/",
    group: "Research source keys",
  },
  "google-scholar": {
    label: "Google Scholar (SerpAPI)",
    description:
      "Paid, optional. Google Scholar has no API; SerpAPI runs its searches for about a cent each (100 free a month). Used only when you turn Google Scholar on in a search's sources.",
    tokenHelp: "SerpAPI key from serpapi.com/manage-api-key",
    tokenUrl: "https://serpapi.com/manage-api-key",
    group: "Research source keys",
  },
  core: {
    label: "CORE",
    description: "Optional. CORE works without a key at a low shared rate; a free key raises it.",
    tokenHelp: "API key from core.ac.uk",
    tokenUrl: "https://core.ac.uk/services/api#form",
    group: "Research source keys",
  },
};

function summaryText(summary: HighlightImportSummary): string {
  const parts = [`${summary.created} new highlight${summary.created === 1 ? "" : "s"}`];
  if (summary.skipped) parts.push(`${summary.skipped} already imported`);
  if (summary.unmatchedBooks.length) {
    parts.push(
      `${summary.unmatchedBooks.length} book${summary.unmatchedBooks.length === 1 ? "" : "s"} not in your library — saved as "… — Highlights" notes in Books`
    );
  }
  return parts.join(" · ");
}

export function ConnectionsPanel() {
  const [connections, setConnections] = useState<ReaderConnectionDto[] | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<ReaderConnectionProvider, string>>>({});
  const [busy, setBusy] = useState<ReaderConnectionProvider | null>(null);

  const load = useCallback(async () => {
    try {
      setConnections((await readerApi.connections()).connections);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not load connections");
      setConnections([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!connections) {
    return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />;
  }

  return (
    <div className="space-y-5">
      {GROUPS.map((group) => (
        <section key={group} className="space-y-2">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{group}</h4>
      {(Object.keys(PROVIDERS) as ReaderConnectionProvider[]).filter((provider) => PROVIDERS[provider].group === group).map((provider) => {
        const info = PROVIDERS[provider];
        const connection = connections.find((candidate) => candidate.provider === provider);
        return (
          <div key={provider} className="rounded-lg border border-black/10 p-3 dark:border-white/10">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">{info.label}</h3>
              {connection?.connected && (
                <span className="text-xs text-emerald-600 dark:text-emerald-400">
                  Connected{connection.account ? ` as ${connection.account}` : ""} {connection.hint ? `(${connection.hint})` : ""}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{info.description}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                type="password"
                autoComplete="off"
                placeholder={info.tokenHelp}
                value={drafts[provider] ?? ""}
                onChange={(event) =>
                  setDrafts((current) => ({ ...current, [provider]: event.target.value }))
                }
                className="h-8 min-w-[220px] flex-1 rounded border border-black/10 bg-transparent px-2 text-xs placeholder:text-muted-foreground dark:border-white/10"
              />
              <button
                type="button"
                disabled={!drafts[provider] || busy === provider}
                onClick={async () => {
                  setBusy(provider);
                  try {
                    await readerApi.saveConnection(provider, drafts[provider] ?? "");
                    setDrafts((current) => ({ ...current, [provider]: "" }));
                    toast.success(`${info.label} connected`);
                    await load();
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Could not connect");
                  } finally {
                    setBusy(null);
                  }
                }}
                className="h-8 rounded bg-primary-fill px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
              >
                {busy === provider ? "Checking…" : connection?.connected ? "Replace" : "Connect"}
              </button>
              {connection?.connected && (
                <button
                  type="button"
                  onClick={async () => {
                    await readerApi.deleteConnection(provider);
                    await load();
                  }}
                  className="h-8 rounded px-2 text-xs text-muted-foreground hover:text-red-500"
                >
                  Disconnect
                </button>
              )}
              <a
                href={info.tokenUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-primary hover:underline"
              >
                Get a token
              </a>
            </div>
          </div>
        );
      })}
        </section>
      ))}
    </div>
  );
}

export function ImportPanel() {
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"kindle" | "readwise" | "zotero" | "hypothesis" | null>(null);
  const [zoteroProgress, setZoteroProgress] = useState<string | null>(null);
  const [lastSummary, setLastSummary] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-black/10 p-3 dark:border-white/10">
        <h3 className="text-sm font-semibold">Kindle — My Clippings.txt</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Plug in your Kindle, open the <code>documents</code> folder and choose{" "}
          <code>My Clippings.txt</code>. Highlights attach to matching books in your library; the rest
          become &quot;… — Highlights&quot; notes. Re-importing skips what you already have.
        </p>
        <input
          ref={fileInput}
          type="file"
          accept=".txt,text/plain"
          className="hidden"
          onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBusy("kindle");
            try {
              const summary = await readerApi.importKindle(file);
              const text = summaryText(summary);
              setLastSummary(text);
              toast.success("Kindle highlights imported", { description: text });
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Import failed");
            } finally {
              setBusy(null);
            }
          }}
        />
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => fileInput.current?.click()}
          className="mt-2 inline-flex h-8 items-center gap-1 rounded bg-primary-fill px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy === "kindle" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
          Choose file
        </button>
      </div>

      <div className="rounded-lg border border-black/10 p-3 dark:border-white/10">
        <h3 className="text-sm font-semibold">Readwise</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Pulls book highlights from Readwise (connect it under Connections first). After the first
          sync only new highlights come in.
        </p>
        <button
          type="button"
          disabled={busy !== null}
          onClick={async () => {
            setBusy("readwise");
            try {
              const summary = await readerApi.importReadwise();
              const text = summaryText(summary);
              setLastSummary(text);
              toast.success("Readwise synced", { description: text });
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Sync failed");
            } finally {
              setBusy(null);
            }
          }}
          className="mt-2 inline-flex h-8 items-center gap-1 rounded bg-primary-fill px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy === "readwise" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Sync now
        </button>
      </div>

      <div className="rounded-lg border border-black/10 p-3 dark:border-white/10">
        <h3 className="text-sm font-semibold">Zotero</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Brings your Zotero library in (connect it under Connections first): collections as folders under
          &quot;Zotero&quot;, papers as Works, PDFs read from your Zotero storage, annotations read-only. Later
          syncs only fetch what changed. Edits stay in Zotero; nothing here changes your Zotero library.
        </p>
        <button
          type="button"
          disabled={busy !== null}
          onClick={async () => {
            setBusy("zotero");
            const total = { folders: 0, created: 0, updated: 0, adopted: 0, copies: 0, annotations: 0, kept: 0 };
            try {
              // A large library syncs in several bounded steps.
              for (let step = 0; step < 40; step++) {
                const result = await researchApi.zoteroSync();
                total.folders += result.folders;
                total.created += result.items.created;
                total.updated += result.items.updated;
                total.adopted += result.items.adopted;
                total.copies += result.copies;
                total.annotations += result.annotations.created + result.annotations.updated;
                total.kept += result.keptDeleted;
                setZoteroProgress(`${total.created + total.updated + total.adopted} items so far…`);
                if (result.done) break;
              }
              const text = [
                `${total.created} new`,
                total.updated ? `${total.updated} updated` : null,
                total.adopted ? `${total.adopted} matched to papers you'd saved` : null,
                total.folders ? `${total.folders} folders` : null,
                total.copies ? `${total.copies} PDFs readable from Zotero` : null,
                total.annotations ? `${total.annotations} annotations` : null,
                total.kept ? `${total.kept} deleted in Zotero but kept here` : null,
              ]
                .filter(Boolean)
                .join(" · ");
              setLastSummary(text);
              toast.success("Zotero synced", { description: text });
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Sync failed");
            } finally {
              setBusy(null);
              setZoteroProgress(null);
            }
          }}
          className="mt-2 inline-flex h-8 items-center gap-1 rounded bg-primary-fill px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy === "zotero" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {busy === "zotero" && zoteroProgress ? zoteroProgress : "Sync now"}
        </button>
      </div>

      <div className="rounded-lg border border-black/10 p-3 dark:border-white/10">
        <h3 className="text-sm font-semibold">Hypothesis</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Your web and PDF annotations: onto papers you&apos;ve saved, otherwise into &quot;… — Hypothesis&quot; notes in a
          Hypothesis folder. Only new annotations come in on later imports.
        </p>
        <button
          type="button"
          disabled={busy !== null}
          onClick={async () => {
            setBusy("hypothesis");
            try {
              const result = await researchApi.importHypothesis(null);
              const text = [
                `${result.matched} on saved papers`,
                result.toNotes ? `${result.toNotes} into ${result.notes || "existing"} note${result.notes === 1 ? "" : "s"}` : null,
                result.skipped ? `${result.skipped} already imported or on local files` : null,
              ]
                .filter(Boolean)
                .join(" · ");
              setLastSummary(text);
              toast.success("Hypothesis imported", { description: text });
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Import failed");
            } finally {
              setBusy(null);
            }
          }}
          className="mt-2 inline-flex h-8 items-center gap-1 rounded bg-primary-fill px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
        >
          {busy === "hypothesis" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Import now
        </button>
      </div>

      {lastSummary && <p className="text-xs text-muted-foreground">Last import: {lastSummary}</p>}
    </div>
  );
}
