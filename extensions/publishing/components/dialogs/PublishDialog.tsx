"use client";

/**
 * Publish a note: one question, where. The Location map shows the article at
 * its address before anything is saved, and choosing a section chooses the
 * site (a section belongs to one). A new section can be named here, so a first
 * article needs no setup.
 */

import { useEffect, useId, useRef, useState } from "react";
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
import { cn } from "@/lib/core/utils";
import { useContentDescriptionStore } from "@/state/content-description-store";
import {
  absoluteAddress,
  checkReachable,
  createMissingSections,
  createPublicItem,
  displayAddress,
  validateAndPublish,
} from "../../lib/client-api";
import { readLastSection, rememberSection } from "../../lib/last-section";
import { newSectionTitles, planLocation, type PlacedThing, type Placement } from "../../lib/location";
import { findSection, type SiteMapSite } from "../../lib/site-map";
import { slugify, titleFromSlug } from "../../lib/slug";
import { usePublishStore } from "../../state/publish-store";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import {
  errorCls,
  fieldCls,
  helpCls,
  labelCls,
  linkBtn,
  mapDialogCls,
  primaryBtn,
  secondaryBtn,
} from "../form-styles";
import { LocationMap } from "../location/LocationMap";
import { PathField } from "../location/PathField";
import { ArticleDetailFields } from "./ArticleDetailFields";

const CONTENT_TYPES = [
  { value: "blog_post", label: "Article" },
  { value: "page", label: "Page" },
  { value: "project", label: "Project" },
  { value: "case_study", label: "Case study" },
];

const ARTICLE: PlacedThing = { kind: "article" };

/** Until the user chooses: the last section used, the only one, or a new one when there are none. */
function firstPlacement(sites: readonly SiteMapSite[]): Placement | null {
  const inside = (siteId: string, parentId: string | null) => ({ siteId, parentId, add: [], end: null });
  const last = findSection(sites, readLastSection());
  if (last) return inside(last.site.id, last.section.id);
  const tops = sites.flatMap((site) => site.sections.map((section) => ({ site, section })));
  if (tops.length === 1 && tops[0].section.sections.length === 0) {
    return inside(tops[0].site.id, tops[0].section.id);
  }
  return tops.length === 0 && sites[0] ? inside(sites[0].id, null) : null;
}

interface PublishDialogProps {
  contentNodeId: string;
  contentTitle: string | null;
  onClose: () => void;
  /** Reload the note's publications. */
  onChanged: () => Promise<void>;
  /** The site, and section if any, the dialog was opened from. */
  from?: { siteId: string; sectionId?: string };
  /** The draft was saved but not published: show where to finish. */
  onNeedsReview?: () => void;
}

export function PublishDialog({
  contentNodeId,
  contentTitle,
  onClose,
  onChanged,
  from,
  onNeedsReview,
}: PublishDialogProps) {
  const id = useId();
  const sites = usePublishTreeStore((s) => s.sites);
  const failed = usePublishTreeStore((s) => s.failed);
  const load = usePublishTreeStore((s) => s.load);
  const [chosen, setChosen] = useState<Placement | null>(null);
  const [sectionName, setSectionName] = useState("");
  // The section's name and its path fill each other in until both are typed.
  const [nameTyped, setNameTyped] = useState(false);
  const [pathTyped, setPathTyped] = useState(false);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState(contentTitle ?? "");
  const [payloadType, setPayloadType] = useState("blog_post");
  // The note's description until the field is edited, emptying it included.
  const [introTyped, setIntroTyped] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const loadDescription = useContentDescriptionStore((s) => s.load);
  const description = useContentDescriptionStore((s) => s.byId[contentNodeId]?.value);
  const introduction = introTyped ?? description ?? "";
  const [busy, setBusy] = useState<"draft" | "publish" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<{ itemId: string; url: string } | null>(null);
  const openPrePublishDialog = usePublishStore((s) => s.openPrePublishDialog);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadDescription(contentNodeId);
  }, [contentNodeId, loadDescription]);

  const opening: Placement | null = from?.sectionId
    ? { siteId: from.siteId, parentId: from.sectionId, add: [], end: null }
    : sites && firstPlacement(from ? sites.filter((s) => s.id === from.siteId) : sites);
  const placement = chosen ?? opening;
  const site = sites?.find((s) => s.id === placement?.siteId);
  const plan = site && placement ? planLocation(site, placement, ARTICLE, slugify(title)) : null;
  const naming = Boolean(plan && (adding || plan.add.length > 0 || !plan.parent));
  const sectionTitles = plan ? newSectionTitles(plan.add, sectionName) : [];
  const ready = Boolean(title.trim() && plan?.ok);

  function choose(next: Placement) {
    setChosen(next);
    setError(null);
  }

  function pick(siteId: string, parentId: string | null) {
    const add = placement?.add ?? [];
    if (parentId !== null && add.length === 0) setAdding(false);
    choose({ siteId, parentId, add, end: placement?.end ?? null });
  }

  function typePath(next: Placement) {
    const last = next.add.at(-1);
    setPathTyped(last !== undefined);
    setAdding(last !== undefined);
    if (!nameTyped) setSectionName(last ? titleFromSlug(last) : "");
    choose(next);
  }

  function nameSection(name: string) {
    setSectionName(name);
    setNameTyped(name !== "");
    setAdding(true);
    if (!placement || pathTyped) return;
    const slug = slugify(name);
    choose({ ...placement, add: slug ? [slug] : [] });
  }

  function dropSection() {
    setSectionName("");
    setNameTyped(false);
    setPathTyped(false);
    setAdding(false);
    if (placement) choose({ ...placement, add: [] });
  }

  async function submit(publish: boolean) {
    if (!ready || busy || !plan || !site || !placement) return;
    setBusy(publish ? "publish" : "draft");
    setError(null);
    try {
      let pathId = plan.parent?.id;
      if (plan.add.length > 0) {
        pathId = await createMissingSections(
          site.id,
          placement.parentId,
          plan.add.map((slug, i) => ({ slug, title: sectionTitles[i] })),
        );
        // It exists now: if the next step fails, a retry must reuse it.
        await load();
        dropSection();
        setChosen({ siteId: site.id, parentId: pathId, add: [], end: plan.end });
      }
      if (!pathId) return;
      const item = await createPublicItem({
        contentNodeId,
        pathId,
        payloadType,
        slug: plan.end,
        publicTitle: title.trim(),
        publicTags: tags,
        ...(payloadType === "blog_post" && { introduction }),
      });
      rememberSection(pathId);

      if (!publish) {
        await onChanged();
        toast.success("Draft saved. Only you can see it.");
        onClose();
        return;
      }
      await publishDraft(item.id, `${site.publicUrl ?? ""}${plan.path}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      void load(); // Something may have taken the address since this opened.
    } finally {
      setBusy(null);
    }
  }

  /** The draft is saved by now, so a failure here leaves it in the Publish view. */
  async function publishDraft(itemId: string, url: string) {
    let outcome: Awaited<ReturnType<typeof validateAndPublish>>;
    try {
      outcome = await validateAndPublish(itemId);
    } catch {
      await onChanged();
      toast.error("Saved as a draft, but it couldn't be published. Try Publish now under Context → Publish.");
      onClose();
      onNeedsReview?.();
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
    onNeedsReview?.();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className={live ? "surface-overlay" : mapDialogCls}>
        {live ? (
          <LiveResult itemId={live.itemId} url={live.url} onClose={onClose} />
        ) : (
          <form
            className="min-w-0 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(true);
            }}
          >
            <DialogHeader>
              <DialogTitle>Publish{contentTitle ? ` “${contentTitle}”` : ""}</DialogTitle>
              <DialogDescription className="text-ink-muted">
                This only chooses its web address. The note stays in its folder.
              </DialogDescription>
            </DialogHeader>

            {sites === null ? (
              failed ? (
                <p role="alert" className={errorCls}>
                  Your sites couldn&apos;t be loaded. Close this and try again.
                </p>
              ) : (
                <p className="flex items-center gap-2 py-4 text-sm">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading your sites…
                </p>
              )
            ) : sites.length === 0 ? (
              <p className="text-sm">
                You don&apos;t have a site yet. Create one in Settings, under Sites &amp; Domains.
              </p>
            ) : (
              <div className="grid gap-6 md:grid-cols-2">
                <LocationMap
                  sites={sites}
                  selected={placement}
                  onSelect={pick}
                  ghosts={
                    plan
                      ? [
                          ...plan.add.map((slug, i) => ({ title: sectionTitles[i], slug, tag: "New" })),
                          ...(naming && plan.add.length === 0
                            ? [{ title: "Your new section", slug: "", tag: "New" }]
                            : []),
                          { title: title.trim() || "Untitled", slug: plan.end, tag: "This article" },
                        ]
                      : []
                  }
                />
                <div className="min-w-0 space-y-4">
                  {!plan && <p className="text-sm">Pick a section, or a site to start a new one.</p>}
                  {plan && naming && (
                    <div>
                      <label htmlFor={`${id}-section`} className={labelCls}>
                        New section
                      </label>
                      <input
                        id={`${id}-section`}
                        className={fieldCls}
                        value={sectionName}
                        onChange={(e) => nameSection(e.target.value)}
                        placeholder="Field Guide"
                        maxLength={120}
                      />
                      {sectionName.trim() && plan.add.length === 0 ? (
                        <p className={errorCls}>Use at least one letter a–z or number.</p>
                      ) : (
                        <p className={helpCls}>
                          {plan.parent ? `A group of articles inside ${plan.parent.title}.` : "Articles live in sections. Name one to start."}
                        </p>
                      )}
                      {plan.parent && (
                        <button type="button" className={cn(linkBtn, "mt-1")} onClick={dropSection}>
                          Don&apos;t add a section
                        </button>
                      )}
                    </div>
                  )}
                  {plan?.parent && !naming && (
                    <button type="button" className={linkBtn} onClick={() => setAdding(true)}>
                      + New section inside {plan.parent.title}
                    </button>
                  )}
                  {plan && site && placement && (
                    <PathField
                      sites={sites}
                      site={site}
                      placement={placement}
                      plan={plan}
                      thing={ARTICLE}
                      sectionTitle={sectionName}
                      onChange={typePath}
                    />
                  )}

                  <div className="space-y-4">
                    <div>
                      <label htmlFor={`${id}-title`} className={labelCls}>
                        Public title
                      </label>
                      <input
                        id={`${id}-title`}
                        className={fieldCls}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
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
                    <ArticleDetailFields
                      contentNodeId={contentNodeId}
                      withIntroduction={payloadType === "blog_post"}
                      introduction={introduction}
                      onIntroduction={setIntroTyped}
                      tags={tags}
                      onTags={setTags}
                    />
                  </div>
                </div>
              </div>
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
            <TriangleAlert className="h-5 w-5 shrink-0 text-ink-danger" aria-hidden />
          ) : (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-ink-accent" aria-hidden />
          )}
          {text.title}
        </DialogTitle>
        <DialogDescription className="text-ink-muted">{text.body}</DialogDescription>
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
