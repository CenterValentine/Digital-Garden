"use client";

/**
 * SitePagesComposer — the visual governance surface for SitePages (S3 shell).
 *
 * Layout: pages rail · page header card · section cards. Edits autosave as a
 * DRAFT (PUT /api/site-pages/[slug]) after a debounce; "Publish changes"
 * promotes the draft to the live config (POST …/publish). "Edit as JSON"
 * opens the validated escape hatch over the same working config.
 *
 * Sprint 4 adds the content picker (bind/ref); Sprint 5 the deep row editor;
 * Sprint 6 the live preview iframe.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { getSurfaceStyles } from "@/lib/design/system";
import { Button } from "@/components/ui/glass/button";
import { toast } from "sonner";
import {
  sitePageConfig,
  isLegacyConfig,
  migrateLegacyConfig,
  type SitePageConfig,
  type ListSection,
  type ListItem,
} from "@/lib/domain/page-layout/schema";
import {
  KINDS,
  KIND_LABELS,
  type PageKind,
  starterConfig,
  slugToSegment,
  emptySection,
  emptyResumeEntry,
  routeInfo,
} from "./defaults";
import { rendersSitePages } from "@/lib/domain/tenancy/site-address";
import { validateResumeConfig } from "@/lib/domain/page-layout/resume";
import { SectionCard } from "./SectionCard";
import { JsonHatch, ResumeShapeHelp } from "./JsonHatch";
import { ContentPicker } from "./ContentPicker";
import { PreviewPane } from "./PreviewPane";
import type { InheritedValues } from "./RowEditor";
import type { ContentIndexDirectory } from "@/app/api/site-pages/content-index/route";

type TenantRow = {
  id: string;
  slug: string;
  displayName: string;
  isPersonal: boolean;
  publicUrl: string | null;
};
type PageListRow = {
  slug: string;
  title: string;
  kind: string;
  visibility: string;
};

interface WorkingPage {
  slug: string;
  title: string;
  kind: PageKind;
  visibility: "draft" | "published";
  config: SitePageConfig;
  /** True once the row exists server-side (controls create-vs-update copy). */
  persisted: boolean;
  hasDraft: boolean;
}

/** "held": a résumé draft with shape problems — not sent until they're fixed. */
type SaveState = "idle" | "saving" | "saved" | "error" | "held";

const inputCls =
  "rounded-md border border-white/10 bg-white/5 px-3 py-1.5 text-sm min-w-0";

/**
 * A failed save's message: the first validation issue (a résumé's shape rules
 * read as sentences) plus a count, rather than a bare "Validation failed".
 */
async function saveErrorMessage(res: Response): Promise<string> {
  const err = (await res.json().catch(() => null)) as
    | { error?: string; issues?: { message?: string }[] }
    | null;
  const issues = err?.issues ?? [];
  const first = issues[0]?.message;
  if (first) return issues.length > 1 ? `${first} (+${issues.length - 1} more)` : first;
  return err?.error ?? `HTTP ${res.status}`;
}

/**
 * The résumé's shape problems, live while editing — the same validator the API
 * enforces, so the author sees why a save will be refused before it is.
 */
function ResumeIssues({ config }: { config: SitePageConfig }) {
  const issues = validateResumeConfig(config);
  if (issues.length === 0) {
    return (
      <p className="font-mono text-[11px] text-emerald-400/80">
        ✓ Résumé shape is valid — four eras, every entry complete.
      </p>
    );
  }
  return (
    <div role="alert" className="rounded-md border border-rose-500/30 bg-rose-500/[0.06] px-3 py-2">
      <p className="mb-1 font-mono text-[10px] uppercase tracking-wider text-rose-300/80">
        {issues.length} {issues.length === 1 ? "problem" : "problems"} — saves are refused until fixed
      </p>
      <ul className="list-disc space-y-0.5 pl-4 text-xs text-rose-200/80">
        {issues.slice(0, 8).map((issue, k) => (
          <li key={k}>{issue.message}</li>
        ))}
        {issues.length > 8 && <li>…and {issues.length - 8} more</li>}
      </ul>
    </div>
  );
}

function toKind(value: string): PageKind {
  return (KINDS as string[]).includes(value) ? (value as PageKind) : "record";
}

export function SitePagesComposer() {
  const glass0 = getSurfaceStyles("glass-0");
  const cardStyle = { background: glass0.background, backdropFilter: glass0.backdropFilter };

  const [tenants, setTenants] = useState<TenantRow[]>([]);
  const [tenantId, setTenantId] = useState("");
  const [pages, setPages] = useState<PageListRow[]>([]);
  const [working, setWorking] = useState<WorkingPage | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [showJson, setShowJson] = useState(false);
  /** Which section (and category) the content picker is connecting, if open. */
  const [picker, setPicker] = useState<
    { sectionIndex: number; replaceItemIndex?: number } | null
  >(null);
  /** Published-item values by ref, for showing inherited fields on bound rows. */
  const [inheritedIndex, setInheritedIndex] = useState<Map<string, InheritedValues>>(
    () => new Map(),
  );
  /** Directories by publicPath ref → their current page refs, for un-syncing. */
  const [directoryRefs, setDirectoryRefs] = useState<Map<string, string[]>>(
    () => new Map(),
  );
  /** Bumped after each successful draft save to remount the preview iframe. */
  const [previewKey, setPreviewKey] = useState(0);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newDraft, setNewDraft] = useState({ slug: "", title: "", kind: "record" as PageKind });

  // Latest working state for the debounced saver (ref updated in an effect —
  // render stays pure, the timer reads current values at fire time).
  const workingRef = useRef<WorkingPage | null>(null);
  const tenantRef = useRef("");
  useEffect(() => {
    workingRef.current = working;
    tenantRef.current = tenantId;
  }, [working, tenantId]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadPages = useCallback(async (tid: string) => {
    const res = await fetch(`/api/site-pages?tenantId=${encodeURIComponent(tid)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { pages: PageListRow[] };
    setPages(data.pages);
    return data.pages;
  }, []);

  // Load the content index once per tenant so connected rows can show their
  // inherited title/date/blurb. Best-effort — a failure just means bound rows
  // show their ref rather than the published title.
  const loadInherited = useCallback(async (tid: string) => {
    try {
      const res = await fetch(
        `/api/site-pages/content-index?tenantId=${encodeURIComponent(tid)}`,
      );
      if (!res.ok) return;
      const data = (await res.json()) as { directories: ContentIndexDirectory[] };
      const map = new Map<string, InheritedValues>();
      const dirMap = new Map<string, string[]>();
      for (const dir of data.directories) {
        dirMap.set(dir.ref, dir.items.map((it) => it.ref));
        for (const it of dir.items) {
          map.set(it.ref, {
            title: it.title,
            date: it.firstPublishedAt?.slice(0, 10),
            blurb: it.excerpt ?? undefined,
          });
        }
      }
      setInheritedIndex(map);
      setDirectoryRefs(dirMap);
    } catch {
      /* non-fatal */
    }
  }, []);

  const inheritedFor = useCallback(
    (ref: string | undefined) => (ref ? inheritedIndex.get(ref) : undefined),
    [inheritedIndex],
  );

  /** The current page refs inside a directory ref (empty if unknown). */
  const expandDirectory = useCallback(
    (pathRef: string): string[] => directoryRefs.get(pathRef) ?? [],
    [directoryRefs],
  );

  const selectPage = useCallback(
    async (slug: string, tid?: string) => {
      const t = tid ?? tenantRef.current;
      try {
        const seg = slugToSegment(slug);
        const res = await fetch(
          `/api/site-pages/${encodeURIComponent(seg)}?tenantId=${encodeURIComponent(t)}`,
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          page:
            | (PageListRow & { config: unknown; draftConfig: unknown | null })
            | null;
        };
        if (!data.page) return;
        const stored = data.page.draftConfig ?? data.page.config;
        // Migrate pre-v1.1 configs on the way in — a direct parse would silently
        // strip the old section `type`/`bind`. First edit re-saves the new shape.
        const raw = isLegacyConfig(stored) ? migrateLegacyConfig(stored) : (stored ?? {});
        const parsed = sitePageConfig.safeParse(raw);
        setWorking({
          slug: data.page.slug,
          title: data.page.title,
          kind: toKind(data.page.kind),
          visibility: data.page.visibility === "published" ? "published" : "draft",
          config: parsed.success ? parsed.data : { sections: [] },
          persisted: true,
          hasDraft: data.page.draftConfig !== null,
        });
        setSaveState("idle");
      } catch (err) {
        toast.error("Failed to load page", {
          description: err instanceof Error ? err.message : "Please try again",
        });
      }
    },
    [],
  );

  // Initial load: tenants → prefer the personal site → its pages → first page.
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/user/tenants");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          tenants: TenantRow[];
          primaryTenantId: string | null;
        };
        setTenants(data.tenants);
        const preferred =
          data.tenants.find((t) => t.isPersonal)?.id ??
          data.primaryTenantId ??
          data.tenants[0]?.id ??
          "";
        setTenantId(preferred);
        if (preferred) {
          void loadInherited(preferred);
          const list = await loadPages(preferred);
          if (list.length > 0) void selectPage(list[0].slug, preferred);
        }
      } catch (err) {
        toast.error("Failed to load sites", {
          description: err instanceof Error ? err.message : "Please try again",
        });
      }
    })();
  }, [loadPages, loadInherited, selectPage]);

  const saveNow = useCallback(async () => {
    const w = workingRef.current;
    const t = tenantRef.current;
    if (!w || !t) return;
    // Mid-edit a résumé is briefly incomplete; the API would refuse every
    // autosave. Hold the draft (the problems panel says why) instead.
    if (w.kind === "resume" && validateResumeConfig(w.config).length > 0) {
      setSaveState("held");
      return;
    }
    setSaveState("saving");
    try {
      const seg = slugToSegment(w.slug);
      const res = await fetch(`/api/site-pages/${encodeURIComponent(seg)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tenantId: t,
          title: w.title.trim() || "Untitled",
          kind: w.kind,
          visibility: w.visibility,
          config: w.config,
        }),
      });
      if (!res.ok) throw new Error(await saveErrorMessage(res));
      setSaveState("saved");
      setWorking((prev) =>
        prev && prev.slug === w.slug ? { ...prev, persisted: true, hasDraft: true } : prev,
      );
      setPreviewKey((k) => k + 1); // draft persisted → refresh the preview iframe
      void loadPages(t);
    } catch (err) {
      setSaveState("error");
      toast.error("Draft save failed", {
        description: err instanceof Error ? err.message : "Please try again",
      });
    }
  }, [loadPages]);

  /** Apply a mutation to the working page and schedule a debounced draft save. */
  const mutate = useCallback(
    (fn: (prev: WorkingPage) => WorkingPage) => {
      setWorking((prev) => (prev ? fn(prev) : prev));
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => void saveNow(), 1200);
    },
    [saveNow],
  );

  /** Immediately persist a metadata patch (visibility, nav) as a draft PUT. */
  const applyAndSave = useCallback(
    async (patch: Partial<WorkingPage>): Promise<boolean> => {
      const w = workingRef.current;
      const t = tenantRef.current;
      if (!w || !t) return false;
      const next = { ...w, ...patch };
      setWorking((prev) => (prev && prev.slug === w.slug ? next : prev));
      if (saveTimer.current) clearTimeout(saveTimer.current);
      setSaveState("saving");
      try {
        const seg = slugToSegment(next.slug);
        const res = await fetch(`/api/site-pages/${encodeURIComponent(seg)}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            tenantId: t,
            title: next.title.trim() || "Untitled",
            kind: next.kind,
            visibility: next.visibility,
            config: next.config,
          }),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(err?.error ?? `HTTP ${res.status}`);
        }
        setSaveState("saved");
        setWorking((prev) =>
          prev && prev.slug === next.slug ? { ...prev, persisted: true, hasDraft: true } : prev,
        );
        setPreviewKey((k) => k + 1);
        void loadPages(t);
        return true;
      } catch (err) {
        setSaveState("error");
        toast.error("Save failed", {
          description: err instanceof Error ? err.message : "Please try again",
        });
        return false;
      }
    },
    [loadPages],
  );

  /** Promote draftConfig → config on the server (content publish). */
  const postPublish = useCallback(async () => {
    const w = workingRef.current;
    const t = tenantRef.current;
    if (!w || !t) return;
    try {
      const seg = slugToSegment(w.slug);
      const res = await fetch(`/api/site-pages/${encodeURIComponent(seg)}/publish`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantId: t }),
      });
      if (!res.ok) throw new Error(await saveErrorMessage(res));
      setWorking((prev) => (prev ? { ...prev, hasDraft: false } : prev));
      setPreviewKey((k) => k + 1);
    } catch (err) {
      toast.error("Publish failed", {
        description: err instanceof Error ? err.message : "Please try again",
      });
    }
  }, []);

  /** Draft → Live: make the page live AND push its current content. */
  const goLive = useCallback(async () => {
    if (await applyAndSave({ visibility: "published" })) {
      await postPublish();
      toast.success("Page is live");
    }
  }, [applyAndSave, postPublish]);

  /** Live: push pending edits to the live page. */
  const publishChanges = useCallback(async () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      await saveNow();
    }
    await postPublish();
    toast.success("Changes published");
  }, [saveNow, postPublish]);

  /** Live → Draft: hide the page (content is kept). */
  const unpublish = useCallback(async () => {
    if (await applyAndSave({ visibility: "draft" })) {
      toast.success("Unpublished — the page now shows its default");
    }
  }, [applyAndSave]);

  const removePage = useCallback(async () => {
    const w = workingRef.current;
    const t = tenantRef.current;
    if (!w || !t) return;
    if (!window.confirm(`Delete page "/${w.slug || "home"}"? This cannot be undone.`)) return;
    try {
      const seg = slugToSegment(w.slug);
      const res = await fetch(
        `/api/site-pages/${encodeURIComponent(seg)}?tenantId=${encodeURIComponent(t)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setWorking(null);
      const list = await loadPages(t);
      if (list.length > 0) void selectPage(list[0].slug);
      toast.success("Page deleted — the route falls back to its built-in default");
    } catch (err) {
      toast.error("Failed to delete", {
        description: err instanceof Error ? err.message : "Please try again",
      });
    }
  }, [loadPages, selectPage]);

  const createPage = useCallback(() => {
    const slug = newDraft.slug.trim();
    const title = newDraft.title.trim();
    if (!title) {
      toast.error("Title is required");
      return;
    }
    setShowNewForm(false);
    setNewDraft({ slug: "", title: "", kind: "record" });
    setWorking({
      slug,
      title,
      kind: newDraft.kind,
      visibility: "draft",
      config: starterConfig(newDraft.kind),
      persisted: false,
      hasDraft: false,
    });
    // First autosave creates the row server-side.
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveNow(), 400);
  }, [newDraft, saveNow]);

  const setSection = (index: number, next: ListSection) =>
    mutate((prev) => {
      const sections = prev.config.sections.slice();
      sections[index] = next;
      return { ...prev, config: { ...prev.config, sections } };
    });

  /**
   * Apply the picker's choice to its section — appending, or REPLACING the item
   * at `replaceItemIndex` (used when editing/swapping an existing directory).
   */
  const addItemsToPickerSection = (items: ListItem[]) => {
    if (!picker) return;
    const { sectionIndex, replaceItemIndex } = picker;
    mutate((prev) => {
      const sections = prev.config.sections.slice();
      const section = sections[sectionIndex];
      if (!section) return prev;
      const list = section.items.slice();
      if (replaceItemIndex != null) list.splice(replaceItemIndex, 1, ...items);
      else list.push(...items);
      sections[sectionIndex] = { ...section, items: list };
      return { ...prev, config: { ...prev.config, sections } };
    });
  };

  /** Append a manual item to a section (the "+ Add manual row" button). */
  const addManualItem = (sectionIndex: number) =>
    mutate((prev) => {
      const sections = prev.config.sections.slice();
      const section = sections[sectionIndex];
      if (!section) return prev;
      sections[sectionIndex] = {
        ...section,
        items: [
          ...section.items,
          prev.kind === "resume" ? emptyResumeEntry() : { title: "New row", status: "done" },
        ],
      };
      return { ...prev, config: { ...prev.config, sections } };
    });

  const site = tenants.find((t) => t.id === tenantId);
  const siteAddress = site?.publicUrl?.replace(/^https?:\/\//, "") ?? "";
  // A site whose public pages never read Site Pages gets an explanation and a
  // way to delete leftovers, not an editor for something nobody will see.
  const supported = !site || rendersSitePages(site);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[210px_minmax(0,1fr)] xl:grid-cols-[210px_minmax(0,1fr)_minmax(360px,38%)]">
      {/* ── Pages rail ─────────────────────────────────────────── */}
      <nav className="space-y-2">
        <select
          aria-label="Site"
          className={`${inputCls} w-full`}
          value={tenantId}
          onChange={(e) => {
            const tid = e.target.value;
            setTenantId(tid);
            setWorking(null);
            void loadInherited(tid);
            void loadPages(tid).then((list) => {
              if (list.length > 0) void selectPage(list[0].slug, tid);
            });
          }}
        >
          {tenants.map((t) => (
            <option key={t.id} value={t.id}>
              {t.displayName}
              {t.isPersonal ? " · personal" : ""}
            </option>
          ))}
        </select>

        <ul className="space-y-1">
          {pages.map((p) => (
            <li key={p.slug}>
              <button
                type="button"
                onClick={() => void selectPage(p.slug)}
                aria-current={working?.slug === p.slug}
                className={`w-full rounded-md border px-3 py-2 text-left text-sm ${
                  working?.slug === p.slug
                    ? "border-white/20 bg-white/10"
                    : "border-transparent hover:bg-white/5"
                }`}
              >
                <span className="block font-medium">{p.title}</span>
                <span className="flex items-center justify-between font-mono text-[10px] text-white/40">
                  /{p.slug}
                  {p.visibility === "published" && (
                    <span className="text-emerald-400/70">live</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>

        {!supported ? null : showNewForm ? (
          <div className="space-y-2 rounded-md border border-white/10 p-3" style={cardStyle}>
            <input
              className={`${inputCls} w-full`}
              placeholder="Title (e.g. Results)"
              value={newDraft.title}
              onChange={(e) => setNewDraft((d) => ({ ...d, title: e.target.value }))}
            />
            <input
              className={`${inputCls} w-full font-mono`}
              placeholder="URL slug — e.g. results"
              value={newDraft.slug}
              onChange={(e) => setNewDraft((d) => ({ ...d, slug: e.target.value }))}
            />
            <select
              className={`${inputCls} w-full`}
              value={newDraft.kind}
              onChange={(e) => setNewDraft((d) => ({ ...d, kind: toKind(e.target.value) }))}
            >
              {KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
            {(() => {
              const r = routeInfo(newDraft.slug, newDraft.kind, siteAddress);
              return (
                <p className={`text-[11px] ${r.status === "wired" ? "text-emerald-400" : "text-amber-400/80"}`}>
                  {r.status === "wired" ? "→ " : "⚠ "}
                  {r.note}
                </p>
              );
            })()}
            <div className="flex gap-2">
              <Button
                type="button"
                onClick={createPage}
                disabled={routeInfo(newDraft.slug, newDraft.kind, siteAddress).status !== "wired"}
              >
                Create
              </Button>
              <button
                type="button"
                className="text-sm text-white/50 hover:text-white/80"
                onClick={() => setShowNewForm(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="w-full rounded-md border border-dashed border-white/20 px-3 py-2 text-left text-sm text-white/50 hover:border-amber-500/50 hover:text-amber-400"
            onClick={() => setShowNewForm(true)}
          >
            + New page…
          </button>
        )}
      </nav>

      {/* ── Composer ───────────────────────────────────────────── */}
      <main className={`min-w-0 space-y-4 ${supported ? "" : "xl:col-span-2"}`}>
        {!supported ? (
          <div className="space-y-3 rounded-lg border border-white/10 p-6 text-sm" style={cardStyle}>
            <h2 className="text-base font-semibold">
              {site?.displayName} doesn&apos;t use Site Pages
            </h2>
            <p>
              Site Pages only appear on your personal site. To put articles on{" "}
              {siteAddress || "this site"}, open Publishing in the left panel, create a
              path there, then add notes to it from each note&apos;s Publish tab.
            </p>
            {working && (
              <p>
                “{working.title}” is saved here, but visitors can&apos;t see it.{" "}
                <button
                  type="button"
                  className="underline underline-offset-4 hover:text-rose-400"
                  onClick={() => void removePage()}
                >
                  Delete it
                </button>
              </p>
            )}
          </div>
        ) : !working ? (
          <div className="rounded-lg border border-white/10 p-10 text-center text-sm text-white/40" style={cardStyle}>
            Select a page — or create one — to start composing.
          </div>
        ) : (
          <>
            <div className="relative flex flex-wrap items-center gap-3 rounded-lg border border-white/10 p-4" style={cardStyle}>
              {/* Status floats on the top border of the container. */}
              <div className="absolute -top-3 right-4 z-10 flex items-center gap-2 rounded-full border border-white/10 bg-[#161b22] px-3 py-1 font-mono text-[10px] uppercase tracking-wider shadow-md">
                <span
                  className={`flex items-center gap-1.5 ${
                    working.visibility === "published" ? "text-emerald-400" : "text-white/55"
                  }`}
                  title={
                    working.visibility === "published"
                      ? "Live to the public"
                      : "Draft — the public sees the built-in default"
                  }
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      working.visibility === "published" ? "bg-emerald-400" : "bg-white/40"
                    }`}
                  />
                  {working.visibility === "published" ? "Live" : "Draft"}
                </span>
                {working.hasDraft && (
                  <span className="border-l border-white/10 pl-2 text-amber-400" title="You have edits that haven't been published yet">
                    Unpublished edits
                  </span>
                )}
              </div>

              <input
                aria-label="Page title"
                className={`${inputCls} text-base font-semibold`}
                value={working.title}
                onChange={(e) => mutate((p) => ({ ...p, title: e.target.value }))}
              />
              <span className="font-mono text-xs text-white/40">/{working.slug || "(home)"}</span>
              <span className="inline-flex items-center rounded-full border border-amber-600/50 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-amber-400">
                {KIND_LABELS[working.kind]}
              </span>
              {(() => {
                const r = routeInfo(working.slug, working.kind, siteAddress);
                const tone =
                  r.status === "wired"
                    ? "text-emerald-400"
                    : r.status === "home"
                      ? "text-white/40"
                      : "text-amber-400";
                return (
                  <span className={`text-[11px] ${tone}`} title={r.note}>
                    {r.status === "wired" ? "→ " : "⚠ "}
                    {r.note}
                  </span>
                );
              })()}
              <span className="flex-1" />
              <a
                href={`/${working.slug}?preview=draft`}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-amber-400/80 hover:text-amber-300"
                title="Open this page (with your unpublished draft) in a new tab"
              >
                Preview ↗
              </a>
              <button
                type="button"
                className="text-xs text-white/40 underline decoration-dotted underline-offset-4 hover:text-white/70"
                onClick={() => setShowJson(true)}
              >
                Edit as JSON
              </button>
              <button
                type="button"
                className="text-xs text-white/30 hover:text-rose-400"
                onClick={() => void removePage()}
              >
                Delete
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-white/10 p-3" style={cardStyle}>
              {working.visibility === "draft" ? (
                <>
                  <Button type="button" onClick={() => void goLive()}>
                    Publish — make live
                  </Button>
                  <span className="text-xs text-white/40">
                    Draft: only you can see it (via Preview). Publishing shows it to everyone.
                  </span>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    disabled={!working.hasDraft}
                    onClick={() => void publishChanges()}
                  >
                    Publish changes
                  </Button>
                  <button
                    type="button"
                    onClick={() => void unpublish()}
                    className="text-xs text-white/40 underline decoration-dotted underline-offset-4 hover:text-rose-400"
                  >
                    Unpublish
                  </button>
                  <span
                    className={`text-xs ${
                      saveState === "error" ? "text-rose-400" : saveState === "held" ? "text-amber-400/80" : "text-white/40"
                    }`}
                  >
                    {saveState === "saving"
                      ? "Saving…"
                      : saveState === "error"
                        ? "Save failed"
                        : saveState === "held"
                          ? "Not saved — fix the problems above"
                          : ""}
                  </span>
                </>
              )}
            </div>

            {working.kind === "resume" && (
              <>
                <ResumeIssues config={working.config} />
                <ResumeShapeHelp embedSchema />
              </>
            )}

            {working.config.sections.map((section, i) => (
              <SectionCard
                key={i}
                section={section}
                index={i}
                total={working.config.sections.length}
                pageKind={working.kind}
                onChange={(next) => setSection(i, next)}
                onRemove={() =>
                  mutate((prev) => ({
                    ...prev,
                    config: { ...prev.config, sections: prev.config.sections.filter((_, j) => j !== i) },
                  }))
                }
                onMove={(dir) =>
                  mutate((prev) => {
                    const sections = prev.config.sections.slice();
                    const j = i + dir;
                    if (j < 0 || j >= sections.length) return prev;
                    [sections[i], sections[j]] = [sections[j], sections[i]];
                    return { ...prev, config: { ...prev.config, sections } };
                  })
                }
                onConnect={() => setPicker({ sectionIndex: i })}
                onReplaceItem={(itemIndex) =>
                  setPicker({ sectionIndex: i, replaceItemIndex: itemIndex })
                }
                onAddManual={() => addManualItem(i)}
                inheritedFor={inheritedFor}
                expandDirectory={expandDirectory}
              />
            ))}

            {/* A résumé's four eras are fixed — they map onto the ring's bands. */}
            {working.kind !== "resume" && (
              <button
                type="button"
                className="rounded-md border border-dashed border-white/20 px-4 py-2.5 text-sm text-white/50 hover:border-amber-500/50 hover:text-amber-400"
                onClick={() =>
                  mutate((p) => ({
                    ...p,
                    config: { ...p.config, sections: [...p.config.sections, emptySection()] },
                  }))
                }
              >
                + Add {working.kind === "garden" ? "category" : "section"}
              </button>
            )}
          </>
        )}
      </main>

      {/* ── Live preview (xl and up) ───────────────────────────── */}
      {supported && working && (
        <div className="hidden xl:block">
          <PreviewPane
            siteAddress={siteAddress}
            slug={working.slug}
            refreshKey={previewKey}
            hasDraft={working.hasDraft}
          />
        </div>
      )}

      {showJson && working && (
        <JsonHatch
          config={working.config}
          pageKind={working.kind}
          onApply={(next) => mutate((p) => ({ ...p, config: next }))}
          onClose={() => setShowJson(false)}
        />
      )}

      {picker && working && (
        <ContentPicker
          tenantId={tenantId}
          sectionLabel={
            working.config.sections[picker.sectionIndex]?.label || "this section"
          }
          // Keep in sync → one directory item (expands at render, stays live).
          // Snapshot → each current page pinned as its own connected item.
          onAddDirectory={(dir, keepInSync) =>
            addItemsToPickerSection(
              keepInSync
                ? [{ ref: dir.ref, status: "done" }]
                : dir.items.map((it) => ({ ref: it.ref, status: "done" })),
            )
          }
          onAddItem={(ref) => addItemsToPickerSection([{ ref, status: "done" }])}
          onClose={() => setPicker(null)}
        />
      )}
    </div>
  );
}
