"use client";

/**
 * Publish a note: one question, "Where?". Choosing a section chooses the site
 * (a section belongs to one), and the address is shown before anything is
 * saved. A new section can be named here, so a first article needs no setup.
 */

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CheckCircle2, Copy, ExternalLink, Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUserTenants } from "@/lib/domain/tenancy/use-user-tenants";
import { cn } from "@/lib/core/utils";
import {
  absoluteAddress,
  checkReachable,
  createPublicItem,
  createSection,
  displayAddress,
  fetchPublicPaths,
  validateAndPublish,
  type PublicPathSummary,
} from "../../lib/client-api";
import { readLastSection, rememberSection } from "../../lib/last-section";
import { slugify } from "../../lib/slug";
import { useAutoSlug } from "../../lib/use-auto-slug";
import { usePublishStore } from "../../state/publish-store";

const CONTENT_TYPES = [
  { value: "blog_post", label: "Article" },
  { value: "page", label: "Page" },
  { value: "project", label: "Project" },
  { value: "case_study", label: "Case study" },
];

/** Select value for "New section on <site>"; anything else is a section id. */
const NEW = "new:";

const labelCls = "mb-1 block text-xs font-medium text-gray-700 dark:text-gray-200";
const fieldCls =
  "w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-white/15 dark:bg-gray-900 dark:text-gray-100 dark:placeholder:text-gray-400";
const helpCls = "mt-1 text-xs text-gray-600 dark:text-gray-300";
const errorCls = "mt-1 text-xs text-rose-700 dark:text-rose-300";
const secondaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/15 dark:text-gray-200 dark:hover:bg-white/5";
const primaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50";

interface PublishDialogProps {
  contentNodeId: string;
  contentTitle: string | null;
  onClose: () => void;
  /** Reload the note's publications. */
  onChanged: () => Promise<void>;
}

export function PublishDialog({ contentNodeId, contentTitle, onClose, onChanged }: PublishDialogProps) {
  const id = useId();
  const { tenants, primaryTenantId, loading: loadingSites, error: sitesError } = useUserTenants();
  const [paths, setPaths] = useState<PublicPathSummary[] | null>(null);
  const [pathsFailed, setPathsFailed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [sectionName, setSectionName] = useState("");
  const [title, setTitle] = useState(contentTitle ?? "");
  const [payloadType, setPayloadType] = useState("blog_post");
  const { slug, setSlug, syncFromTitle, error: slugError } = useAutoSlug(slugify(contentTitle ?? ""));
  const [busy, setBusy] = useState<"draft" | "publish" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<{ itemId: string; url: string } | null>(null);
  const openPrePublishDialog = usePublishStore((s) => s.openPrePublishDialog);

  const loadPaths = useCallback(
    () =>
      fetchPublicPaths().then(
        (p) => {
          setPaths(p);
          setPathsFailed(false);
        },
        () => setPathsFailed(true),
      ),
    [],
  );
  useEffect(() => {
    void loadPaths();
  }, [loadPaths]);

  const loading = !pathsFailed && !sitesError && (loadingSites || paths === null);
  const sections = paths ?? [];

  // What is selected until the user chooses: the last section used, the only
  // one there is, or a new one when there are none. Otherwise ask.
  let where = chosen;
  if (where === null && !loading) {
    const last = readLastSection();
    const firstSite = primaryTenantId ?? tenants[0]?.id;
    if (sections.some((p) => p.id === last)) where = last;
    else if (sections.length === 1) where = sections[0].id;
    else if (sections.length === 0 && firstSite) where = `${NEW}${firstSite}`;
  }

  const newSectionSite = where?.startsWith(NEW)
    ? tenants.find((t) => t.id === where.slice(NEW.length))
    : undefined;
  const section = sections.find((p) => p.id === where);
  const sectionSlug = slugify(sectionName);
  const base = newSectionSite
    ? `${newSectionSite.publicUrl ?? ""}/${sectionSlug || "…"}`
    : (section?.publicUrl ?? null);

  const ready =
    Boolean(title.trim() && slug && !slugError) &&
    Boolean(section || (newSectionSite && sectionName.trim() && sectionSlug));

  async function submit(publish: boolean) {
    if (!ready || busy) return;
    setBusy(publish ? "publish" : "draft");
    setError(null);
    try {
      let pathId = section?.id;
      if (!pathId && newSectionSite) {
        pathId = await createSection({
          title: sectionName.trim(),
          slug: sectionSlug,
          tenantId: newSectionSite.id,
        });
        // It exists now: if the next step fails, a retry must reuse it.
        await loadPaths();
        setChosen(pathId);
      }
      if (!pathId) return;
      const item = await createPublicItem({
        contentNodeId,
        pathId,
        payloadType,
        slug,
        publicTitle: title.trim(),
      });
      rememberSection(pathId);

      if (!publish) {
        await onChanged();
        toast.success("Draft saved. Only you can see it.");
        onClose();
        return;
      }
      await publishDraft(item.id, base ? `${base}/${slug}` : `/${slug}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  }

  /** The draft is saved by now, so a failure here leaves it in the Publish tab. */
  async function publishDraft(itemId: string, url: string) {
    let outcome: Awaited<ReturnType<typeof validateAndPublish>>;
    try {
      outcome = await validateAndPublish(itemId);
    } catch {
      await onChanged();
      toast.error("Saved as a draft, but it couldn't be published. Try Publish now in the Publish tab.");
      onClose();
      return;
    }
    await onChanged();
    if (outcome === "published") {
      setLive({ itemId, url: absoluteAddress(url) });
      return;
    }
    toast.info("Saved as a draft.");
    onClose();
    openPrePublishDialog(itemId);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto text-gray-900 dark:text-gray-100">
        {live ? (
          <LiveResult itemId={live.itemId} url={live.url} onClose={onClose} />
        ) : (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(true);
            }}
          >
            <DialogHeader>
              <DialogTitle>Publish{contentTitle ? ` “${contentTitle}”` : ""}</DialogTitle>
              <DialogDescription className="text-gray-600 dark:text-gray-300">
                Choose where it goes. Your note stays as it is.
              </DialogDescription>
            </DialogHeader>

            {loading ? (
              <p className="flex items-center gap-2 py-4 text-sm">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading your sites…
              </p>
            ) : pathsFailed || sitesError ? (
              <p role="alert" className={errorCls}>
                Your sites couldn&apos;t be loaded. Close this and try again.
              </p>
            ) : tenants.length === 0 ? (
              <p className="text-sm">
                You don&apos;t have a site yet. Create one in Settings, under Sites &amp; Domains.
              </p>
            ) : (
              <>
                <div>
                  <label htmlFor={`${id}-where`} className={labelCls}>
                    Where?
                  </label>
                  <select
                    id={`${id}-where`}
                    className={fieldCls}
                    value={where ?? ""}
                    onChange={(e) => {
                      setChosen(e.target.value);
                      setError(null);
                    }}
                  >
                    {where === null && (
                      <option value="" disabled>
                        Choose a section
                      </option>
                    )}
                    {tenants.map((site) => (
                      <optgroup
                        key={site.id}
                        label={site.publicUrl ? displayAddress(site.publicUrl) : site.displayName}
                      >
                        {sections
                          .filter((p) => p.tenantId === site.id)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.title} ({p.itemCount} {p.itemCount === 1 ? "article" : "articles"})
                            </option>
                          ))}
                        <option value={`${NEW}${site.id}`}>+ New section on {site.displayName}…</option>
                      </optgroup>
                    ))}
                  </select>
                </div>

                {newSectionSite && (
                  <div>
                    <label htmlFor={`${id}-section`} className={labelCls}>
                      Section name
                    </label>
                    <input
                      id={`${id}-section`}
                      className={fieldCls}
                      value={sectionName}
                      onChange={(e) => setSectionName(e.target.value)}
                      placeholder="Field Guide"
                      maxLength={120}
                      autoFocus
                    />
                    <p className={helpCls}>
                      {sectionName.trim() && !sectionSlug
                        ? "Use at least one letter or number."
                        : `A group of articles on ${newSectionSite.displayName}.`}
                    </p>
                  </div>
                )}

                {base !== null && (
                  <div>
                    <label htmlFor={`${id}-slug`} className={labelCls}>
                      Address
                    </label>
                    <p className="break-all font-mono text-xs text-gray-600 dark:text-gray-300">
                      {displayAddress(base)}/
                    </p>
                    <input
                      id={`${id}-slug`}
                      className={cn(fieldCls, "mt-1 font-mono")}
                      value={slug}
                      onChange={(e) => setSlug(e.target.value)}
                      aria-invalid={Boolean(slugError)}
                      spellCheck={false}
                    />
                    {slugError && <p className={errorCls}>{slugError}</p>}
                  </div>
                )}

                {/* Open when there is no title, so the missing one is visible. */}
                <details open={!contentTitle?.trim()}>
                  <summary className="cursor-pointer text-xs font-medium text-gray-700 dark:text-gray-200">
                    More options
                  </summary>
                  <div className="mt-3 space-y-4">
                    <div>
                      <label htmlFor={`${id}-title`} className={labelCls}>
                        Public title
                      </label>
                      <input
                        id={`${id}-title`}
                        className={fieldCls}
                        value={title}
                        onChange={(e) => {
                          setTitle(e.target.value);
                          syncFromTitle(e.target.value);
                        }}
                        maxLength={255}
                      />
                      {!title.trim() && <p className={errorCls}>Add a title.</p>}
                    </div>
                    <div>
                      <label htmlFor={`${id}-type`} className={labelCls}>
                        Type
                      </label>
                      <select
                        id={`${id}-type`}
                        className={fieldCls}
                        value={payloadType}
                        onChange={(e) => setPayloadType(e.target.value)}
                      >
                        {CONTENT_TYPES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </details>
              </>
            )}

            {error && (
              <p role="alert" className={errorCls}>
                {error}
              </p>
            )}

            <DialogFooter className="gap-2 sm:space-x-0">
              <button
                type="button"
                className={secondaryBtn}
                disabled={!ready || busy !== null}
                onClick={() => void submit(false)}
              >
                {busy === "draft" ? "Saving…" : "Save draft"}
              </button>
              <button type="submit" className={primaryBtn} disabled={!ready || busy !== null}>
                {busy === "publish" ? "Publishing…" : "Publish"}
              </button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

type Check = "checking" | "open" | "closed" | "unknown";

const CHECK_TEXT: Record<Check, { title: string; body: string }> = {
  checking: { title: "Published. Checking the address…", body: "Opening the page as a visitor would." },
  open: { title: "It's live", body: "Anyone with the link can read it." },
  closed: {
    title: "Published, but the page didn't open",
    body: "It can take a minute to appear. If it still doesn't open, check the site in Settings, under Sites & Domains.",
  },
  unknown: {
    title: "Published",
    body: "We couldn't check the address from here. Open it to make sure the site is connected.",
  },
};

function LiveResult({ itemId, url, onClose }: { itemId: string; url: string; onClose: () => void }) {
  const [check, setCheck] = useState<Check>("checking");
  const viewRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    let current = true;
    viewRef.current?.focus();
    checkReachable(itemId).then((reachable) => {
      if (current) setCheck(reachable === null ? "unknown" : reachable ? "open" : "closed");
    });
    return () => {
      current = false;
    };
  }, [itemId]);

  const text = CHECK_TEXT[check];
  return (
    <div className="space-y-4">
      <DialogHeader aria-live="polite">
        <DialogTitle className="flex items-center gap-2">
          {check === "checking" ? (
            <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden />
          ) : check === "closed" ? (
            <TriangleAlert className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
          ) : (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
          )}
          {text.title}
        </DialogTitle>
        <DialogDescription className="text-gray-600 dark:text-gray-300">{text.body}</DialogDescription>
      </DialogHeader>
      <p className="break-all font-mono text-sm">{displayAddress(url)}</p>
      <DialogFooter className="gap-2 sm:space-x-0">
        <button type="button" className={secondaryBtn} onClick={onClose}>
          Done
        </button>
        <button
          type="button"
          className={secondaryBtn}
          onClick={() =>
            void navigator.clipboard.writeText(url).then(
              () => toast.success("Link copied"),
              () => toast.error("Couldn't access the clipboard."),
            )
          }
        >
          <Copy className="h-4 w-4" aria-hidden /> Copy link
        </button>
        <a ref={viewRef} href={url} target="_blank" rel="noopener noreferrer" className={primaryBtn}>
          <ExternalLink className="h-4 w-4" aria-hidden /> View
        </a>
      </DialogFooter>
    </div>
  );
}
