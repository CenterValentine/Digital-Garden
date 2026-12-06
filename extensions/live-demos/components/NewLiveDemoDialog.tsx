"use client";

/**
 * + New → Code → Live Demo… (LIVE-DEMOS-PLAN.md §4.2).
 *
 * Creates a draft demo through the ordinary content route, so it lands in the
 * tree like anything else, with index.html + styles.css as its children.
 * WHERE it goes is decided by the "+" the user pressed (owner, 2026-12-05);
 * the dialog only shows that location and lets it be changed. Every demo
 * starts as a Draft: creating never publishes.
 */

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Folder, Globe, HelpCircle, RefreshCw } from "lucide-react";
import { useTreeTargetStore } from "@/state/tree-target-store";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/client/ui/tooltip";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ContentTreePicker, type PickerTarget } from "@/components/content/pickers/ContentTreePicker";
import { resolveServerCreateParent } from "@/lib/domain/content/create-target";
import { syncTreeQuietly, withOptimisticTreeRow } from "@/lib/features/content/tree-optimistic";
import { useContentStore } from "@/state/content-store";
import { checkDemoSlug, DEMO_SUFFIX_LENGTH, randomDemoSuffix, slugifyDemoPrefix } from "../lib/slug";
import { liveDemosApi } from "../lib/api";
import { useLiveDemos } from "../state/live-demos-store";

type ExpiryChoice = "14" | "30" | "date" | "never";
/** Where a demo may be created: anything that holds content, except another demo. */
const LOCATION_TYPES = new Set(["folder", "note"]);

const STARTER_HTML = (title: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title.replace(/[<>&]/g, "")}</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <main>
    <h1>${title.replace(/[<>&]/g, "")}</h1>
    <p>Replace this page with the mockup. Ask AI, paste a Claude design, or edit it here.</p>
  </main>
</body>
</html>
`;

const STARTER_CSS = `:root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; }
main { max-width: 40rem; padding: 2rem 1.25rem; }
h1 { margin: 0 0 0.5rem; }
`;

function addDays(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
}

async function createChild(parentId: string, body: Record<string, unknown>): Promise<void> {
  const response = await fetch("/api/content/content", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ parentId, ...body }),
  });
  if (!response.ok) throw new Error("Couldn't add the starter files.");
}

export function NewLiveDemoDialog() {
  const { open, parentId, session } = useLiveDemos((state) => state.dialog);
  const closeDialog = useLiveDemos((state) => state.closeDialog);
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : closeDialog())}>
      <DialogContent className="max-w-lg">
        {open && <NewLiveDemoForm key={session} parentId={parentId} closeDialog={closeDialog} />}
      </DialogContent>
    </Dialog>
  );
}

function NewLiveDemoForm({ parentId, closeDialog }: { parentId: string | null; closeDialog: () => void }) {
  const open = true;

  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [prefixTouched, setPrefixTouched] = useState(false);
  const [suffix, setSuffix] = useState(() => randomDemoSuffix());
  const [origin, setOrigin] = useState("");
  const [availability, setAvailability] = useState<{ slug: string; ok: boolean; reason: string | null } | null>(null);
  const [expiry, setExpiry] = useState<ExpiryChoice>("14");
  const [expiryDate, setExpiryDate] = useState("");
  // The "+" target, resolved once to server space; "Change" replaces it.
  const [location, setLocation] = useState<{ id: string | null; title: string | null }>(() => {
    const id = resolveServerCreateParent(parentId);
    const addTarget = useTreeTargetStore.getState().addTarget;
    const title = id === null ? "the top level" : addTarget && addTarget.serverParentId === id ? addTarget.label : null;
    return { id, title };
  });
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const checkSeq = useRef(0);

  // A "+" from somewhere other than the tree's own target (a context menu):
  // look the title up once.
  useEffect(() => {
    if (location.title !== null || location.id === null) return;
    let cancelled = false;
    void fetch(`/api/content/content/${location.id}`)
      .then((response) => response.json())
      .then((body: { data?: { title?: string } }) => {
        if (!cancelled) setLocation((current) => (current.id === location.id ? { ...current, title: body.data?.title ?? "this folder" } : current));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [location.id, location.title]);

  const effectivePrefix = prefixTouched ? slugifyDemoPrefix(prefix) : slugifyDemoPrefix(name);
  const slug = `${effectivePrefix || "demo"}-${suffix}`;
  const localCheck = checkDemoSlug(slug);

  // Ask the server whether the address is free (debounced, latest wins).
  useEffect(() => {
    if (!open || !localCheck.valid) return;
    const seq = ++checkSeq.current;
    const timer = setTimeout(async () => {
      const result = await liveDemosApi.checkSlug(slug);
      if (seq !== checkSeq.current) return;
      if (result.data) {
        setOrigin(result.data.origin);
        setAvailability({ slug, ok: result.data.available, reason: result.data.reason });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [open, slug, localCheck.valid]);

  const addressProblem = !localCheck.valid
    ? localCheck.reason ?? "Invalid address."
    : availability && availability.slug === slug && !availability.ok
      ? availability.reason ?? "That address is taken."
      : null;

  const expiresAt =
    expiry === "never" ? null : expiry === "date" ? (expiryDate ? new Date(`${expiryDate}T23:59:59`).toISOString() : "") : addDays(Number(expiry));
  const canCreate =
    !busy && name.trim().length > 0 && !addressProblem && expiresAt !== "";

  async function handleCreate() {
    if (!canCreate) return;
    setBusy(true);
    const title = name.trim();
    const serverParent = location.id;
    try {
      const created = await withOptimisticTreeRow(
        { title, contentType: "demo", parentId: serverParent },
        async () => {
          const response = await fetch("/api/content/content", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title,
              parentId: serverParent,
              contentType: "demo",
              demo: { slug, expiresAt },
            }),
          });
          const body = (await response.json().catch(() => ({}))) as { success?: boolean; data?: { id: string }; error?: { message?: string } };
          if (!response.ok || !body.success || !body.data) throw new Error(body.error?.message ?? "Couldn't create the demo.");
          return body.data;
        },
        (data) => data.id,
      );
      await createChild(created.id, { title: "index.html", html: STARTER_HTML(title) });
      await createChild(created.id, { title: "styles.css", code: STARTER_CSS, language: "css" });
      syncTreeQuietly();
      closeDialog();
      useContentStore.getState().setSelectedContentId(created.id, { title, contentType: "demo" });
      toast.success("Live Demo created as a draft", { description: "Preview it, then publish when it's ready." });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't create the demo.");
      setBusy(false);
    }
  }

  const fieldClass =
    "h-9 w-full rounded-md border border-border bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-primary/40";

  return (
    <>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Globe className="h-4 w-4" /> New Live Demo
          </DialogTitle>
          <DialogDescription>
            A website built from garden items, published at its own address when you&apos;re ready.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Name</span>
            <input
              autoFocus
              className={fieldClass}
              value={name}
              placeholder="Acme — Support Portal"
              onChange={(event) => setName(event.target.value)}
            />
          </label>

          <div className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Address</span>
            <div className="flex items-center gap-1 text-sm">
              <input
                className={`${fieldClass} min-w-0 flex-1`}
                value={prefixTouched ? prefix : effectivePrefix}
                placeholder="acme-support"
                onChange={(event) => {
                  setPrefixTouched(true);
                  setPrefix(event.target.value);
                }}
                aria-label="Address prefix"
              />
              <span className="shrink-0 font-mono text-muted-foreground">-{suffix}.{origin || "…"}</span>
              <button
                type="button"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-muted"
                title={`New ${DEMO_SUFFIX_LENGTH}-character suffix`}
                onClick={() => setSuffix(randomDemoSuffix())}
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
            {addressProblem ? (
              <p className="text-xs text-red-600 dark:text-red-400">{addressProblem}</p>
            ) : (
              <p className="text-xs text-muted-foreground">The random ending keeps the address hard to guess.</p>
            )}
            {/* Owner ask (2026-12-05): a question with the answer in a tooltip, so it never moves the form. */}
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <HelpCircle className="h-3.5 w-3.5" aria-hidden />
                    Why do we use a different domain?
                  </button>
                </TooltipTrigger>
                <TooltipContent
                  side="bottom"
                  align="start"
                  className="max-w-xs border border-border bg-popover px-3 py-2 leading-relaxed text-popover-foreground shadow-md"
                >
                  A demo runs code that you or an AI wrote. Browsers let code act with the sign-in of the site it runs
                  on, so on your garden&apos;s address that code could read your notes or change them as you. On its own
                  domain{origin ? ` (${origin})` : ""} it can&apos;t see your sign-in, your notes or anything else in your
                  garden. Prospects get a working site, and your garden stays out of its reach.
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>

          <div className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Expires</span>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              {(["14", "30", "date", "never"] as ExpiryChoice[]).map((choice) => (
                <label key={choice} className="inline-flex items-center gap-1.5">
                  <input type="radio" name="demo-expiry" checked={expiry === choice} onChange={() => setExpiry(choice)} />
                  {choice === "14" ? "14 days" : choice === "30" ? "30 days" : choice === "date" ? "Date…" : "Never"}
                </label>
              ))}
              {expiry === "date" && (
                <input
                  type="date"
                  className={`${fieldClass} h-8 w-auto`}
                  value={expiryDate}
                  min={new Date().toISOString().slice(0, 10)}
                  onChange={(event) => setExpiryDate(event.target.value)}
                />
              )}
            </div>
            {expiry === "never" && (
              <p className="text-xs text-amber-700 dark:text-amber-400">It stays public until you unpublish it.</p>
            )}
          </div>

          <div className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Location</span>
            <div className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
              <Folder className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{location.title ?? "…"}</span>
              <button
                type="button"
                className="shrink-0 text-xs text-primary hover:underline"
                onClick={(event) => setPickerAnchor(event.currentTarget)}
              >
                Change
              </button>
            </div>
            <p className="text-xs text-muted-foreground">Starts with index.html and styles.css inside the demo.</p>
          </div>
        </div>

        <DialogFooter>
          <button type="button" className="h-9 rounded-md px-3 text-sm hover:bg-muted" onClick={closeDialog}>
            Cancel
          </button>
          <button
            type="button"
            className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50"
            disabled={!canCreate}
            onClick={handleCreate}
          >
            {busy ? "Creating…" : "Create draft"}
          </button>
        </DialogFooter>

        {pickerAnchor && (
          <ContentTreePicker
            anchorEl={pickerAnchor}
            eligibleTypes={LOCATION_TYPES}
            searchPlaceholder="Where should the demo go?"
            onPick={(target: PickerTarget) => {
              setLocation({ id: target.id, title: target.title });
              setPickerAnchor(null);
            }}
            onClose={() => setPickerAnchor(null)}
          />
        )}
    </>
  );
}
