"use client";

/**
 * Design one theme: your real pages on the left, the choices on the right
 * (PUBLISHED-THEMES-PLAN §8). Every change saves to the draft and shows in the
 * preview. Visitors see nothing until Publish.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import { Copy, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/client/ui/dialog";
import { errorCls, fieldCls, helpCls, primaryBtn } from "@/extensions/publishing/components/form-styles";
import { cn } from "@/lib/core/utils";
import type { ThemeContent } from "@/lib/domain/publishing/themes/contract";
import type { PageKind } from "@/lib/domain/publishing/themes/parts";
import { useSettingsStore } from "@/state/settings-store";
import { ArtPanel } from "./ArtPanel";
import { errorText, themeApi, ThemeApiError, type LinkTargets, type ThemeDetail, type ThemeImage } from "./client";
import { CodePanel } from "./CodePanel";
import { ColorsPanel } from "./ColorsPanel";
import { iconBtn, Segmented, smallBtn } from "./controls";
import { LayoutPanel } from "./LayoutPanel";
import { LinksPanel } from "./LinksPanel";
import { ThemePreview, type Device } from "./ThemePreview";
import { TypePanel } from "./TypePanel";

type Page = "front" | "directory" | "article";
const PAGE_LABELS: Record<Page, string> = { front: "Front", directory: "Directory", article: "Article" };
const TABS = { colors: "Colors", type: "Type", layout: "Layout", art: "Art", links: "Links", code: "Code" };

export function DesignDialog({
  themeId,
  kinds,
  onClose,
}: {
  themeId: string;
  /** The kinds of page whose parts this site lets you arrange. */
  kinds?: readonly PageKind[];
  onClose: () => void;
}) {
  const [theme, setTheme] = useState<ThemeDetail | null>(null);
  const [content, setContent] = useState<ThemeContent | null>(null);
  const [targets, setTargets] = useState<LinkTargets | null>(null);
  const [images, setImages] = useState<ThemeImage[]>([]);
  const [base, setBase] = useState<string | null>(null);
  const [status, setStatus] = useState<"saved" | "saving" | "error">("saved");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  /** Goes up when the draft is replaced from the server, to refresh typed fields. */
  const [loads, setLoads] = useState(0);
  const [version, setVersion] = useState(0);
  const [device, setDevice] = useState<Device>("desktop");
  const [tab, setTab] = useState("colors");
  const [mode, setMode] = useState<"light" | "dark">("light");
  /** Where the preview was last sent, and where it actually is now. */
  const [sent, setSent] = useState({ path: "", now: false, n: 0 });
  const [at, setAt] = useState({ path: "", now: false });

  const revision = useRef(0);
  const latest = useRef<ThemeContent | null>(null);
  const dirty = useRef(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<number | undefined>(undefined);

  const adopt = useCallback((next: ThemeDetail) => {
    revision.current = next.revision;
    latest.current = next.content;
    dirty.current = false;
    setTheme(next);
    setContent(next.content);
    setLoads((n) => n + 1);
  }, []);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const detail = await themeApi<ThemeDetail>(`/${themeId}`);
        const [links, pictures, preview] = await Promise.all([
          themeApi<LinkTargets>(`/site?tenantId=${detail.tenantId}`),
          themeApi<ThemeImage[]>(`/images?tenantId=${detail.tenantId}`),
          themeApi<{ path: string }>(`/${themeId}/preview-link`, { method: "POST" }),
        ]);
        if (!live) return;
        adopt(detail);
        setTargets(links);
        setImages(pictures);
        setBase(preview.path);
      } catch (err) {
        if (live) setError(errorText(err));
      }
    })();
    return () => {
      live = false;
    };
  }, [themeId, adopt]);

  /** One save at a time, each on the revision the last one returned. */
  const save = useCallback(() => {
    queue.current = queue.current.then(async () => {
      if (!dirty.current || !latest.current) return;
      dirty.current = false;
      setStatus("saving");
      try {
        const result = await themeApi<ThemeDetail>(`/${themeId}`, {
          method: "PATCH",
          body: { revision: revision.current, content: latest.current },
        });
        revision.current = result.revision;
        setTheme(result);
        setStatus("saved");
        setError(null);
        setVersion((n) => n + 1);
      } catch (err) {
        setStatus("error");
        setError(errorText(err));
        if (err instanceof ThemeApiError && err.status === 409) {
          // Changed somewhere else (your AI, another window): show that copy.
          adopt(await themeApi<ThemeDetail>(`/${themeId}`));
          setVersion((n) => n + 1);
        }
      }
    });
    return queue.current;
  }, [themeId, adopt]);

  const change = (next: ThemeContent) => {
    setContent(next);
    latest.current = next;
    dirty.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 500);
  };

  const flush = () => {
    // A box being typed in saves when it is left.
    (document.activeElement as HTMLElement | null)?.blur();
    window.clearTimeout(timer.current);
    return save();
  };

  const close = () => void flush().then(onClose);

  /** Publish, undo and restore change the live site, so re-read everything after. */
  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await flush();
      await run();
      adopt(await themeApi<ThemeDetail>(`/${themeId}`));
      await useSettingsStore.getState().fetchFromBackend();
      setVersion((n) => n + 1);
      toast.success(done);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const pages: Record<Page, string | null> | null = targets?.pages ?? null;
  const go = (path: string, now: boolean) => {
    setSent((last) => ({ path, now, n: last.n + 1 }));
    setAt({ path, now });
  };
  const link = () => `${window.location.origin}${base}${at.path}`;

  const notes = theme ? [...theme.notes].sort((a, b) => Number(a.level !== "removed") - Number(b.level !== "removed")) : [];

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      {/* Sits under the app's top bar, which stays above dialogs. */}
      <DialogContent className="top-16 flex h-[calc(100dvh-5rem)] w-[calc(100vw-2rem)] translate-y-0 max-w-none flex-col gap-0 overflow-hidden border-(--edge) surface-overlay p-0 text-ink sm:rounded-xl">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-(--edge) py-2 pl-4 pr-12">
          <DialogTitle className="sr-only">Design your theme</DialogTitle>
          <DialogDescription className="sr-only">
            Change colors, type, layout and art, and see your own pages update.
          </DialogDescription>
          {theme ? (
            <input
              key={theme.name}
              defaultValue={theme.name}
              aria-label="Theme name"
              maxLength={80}
              className={cn(fieldCls, "w-56 py-1 font-medium")}
              onBlur={(event) => {
                const name = event.target.value.trim();
                if (!name || name === theme.name) {
                  event.target.value = theme.name;
                  return;
                }
                void act(
                  () => themeApi(`/${themeId}`, { method: "PATCH", body: { revision: revision.current, name } }),
                  "Renamed.",
                );
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          ) : null}
          {theme?.live ? (
            <span className="rounded-full border border-current px-1.5 text-[11px] text-ink-brand">On your site</span>
          ) : null}
          <span role="status" className="text-xs text-ink-muted">
            {status === "saving" ? "Saving draft…" : status === "error" ? "Not saved" : theme ? "Draft saved" : ""}
          </span>
          <span className="ml-auto">
            {theme && !theme.live ? (
              confirmingDelete ? (
                <span className="flex items-center gap-2 text-sm">
                  Delete this theme?
                  <button type="button" className={smallBtn} onClick={() => setConfirmingDelete(false)}>Keep it</button>
                  <button
                    type="button"
                    className={`${smallBtn} text-ink-danger`}
                    onClick={async () => {
                      try {
                        await themeApi(`/${themeId}`, { method: "DELETE" });
                        toast.success(`${theme.name} was deleted.`);
                        onClose();
                      } catch (err) {
                        setError(errorText(err));
                      }
                    }}
                  >
                    Delete
                  </button>
                </span>
              ) : (
                <button type="button" className={iconBtn} aria-label="Delete theme" title="Delete theme" onClick={() => setConfirmingDelete(true)}>
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              )
            ) : null}
          </span>
        </div>

        {error ? <p role="alert" className={`${errorCls} px-4 py-1`}>{error}</p> : null}

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <div className="flex min-h-[40%] min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-2 border-b border-(--edge) px-3 py-1.5">
              <Segmented
                label="Page to preview"
                value={(Object.keys(PAGE_LABELS) as Page[]).find((p) => pages?.[p] === at.path) ?? ("" as Page)}
                onChange={(page) => {
                  const path = pages?.[page];
                  if (path === null || path === undefined) toast.info("Publish something first, then it can be previewed here.");
                  else go(path, at.now);
                }}
                options={(Object.keys(PAGE_LABELS) as Page[]).map((value) => ({ value, label: PAGE_LABELS[value] }))}
              />
              <Segmented<Device>
                label="Screen size"
                value={device}
                onChange={setDevice}
                options={[
                  { value: "desktop", label: "Desktop" },
                  { value: "tablet", label: "Tablet" },
                  { value: "phone", label: "Phone" },
                ]}
              />
              <Segmented<"light" | "dark">
                label="Light or dark"
                value={mode}
                onChange={setMode}
                options={[
                  { value: "light", label: "Light" },
                  { value: "dark", label: "Dark" },
                ]}
              />
              <Segmented
                label="Before or after"
                value={at.now ? "before" : "after"}
                onChange={(value) => go(at.path, value === "before")}
                options={[
                  { value: "before", label: "Before" },
                  { value: "after", label: "After" },
                ]}
              />
              <span className="ml-auto flex items-center gap-1">
                <button type="button" className={iconBtn} disabled={!base} aria-label="Open full preview" title="Open full preview" onClick={() => window.open(link(), "_blank", "noopener")}>
                  <ExternalLink className="h-4 w-4" aria-hidden />
                </button>
                <button
                  type="button"
                  className={iconBtn}
                  disabled={!base}
                  aria-label="Copy preview link"
                  title="Copy preview link (works for 7 days, no sign-in)"
                  onClick={() => {
                    void navigator.clipboard.writeText(link()).then(
                      () => toast.success("Link copied. Anyone with it can see this preview for 7 days."),
                      () => toast.error("Couldn't copy. Open the preview and copy its address."),
                    );
                  }}
                >
                  <Copy className="h-4 w-4" aria-hidden />
                </button>
                <button
                  type="button"
                  className={iconBtn}
                  disabled={!base}
                  aria-label="Turn off the old preview link"
                  title="Turn off the old link and make a new one"
                  onClick={async () => {
                    try {
                      await themeApi(`/${themeId}/preview-link`, { method: "DELETE" });
                      const next = await themeApi<{ path: string }>(`/${themeId}/preview-link`, { method: "POST" });
                      setBase(next.path);
                      go(at.path, at.now);
                      toast.success("The old link no longer works.");
                    } catch (err) {
                      setError(errorText(err));
                    }
                  }}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden />
                </button>
              </span>
            </div>
            {base ? (
              <ThemePreview
                src={`${base}${sent.path}${sent.now ? "?now=1" : ""}`}
                navigation={sent.n}
                device={device}
                mode={mode}
                version={version}
                onNavigate={(pathname, search) => {
                  if (pathname.startsWith(base)) setAt({ path: pathname.slice(base.length), now: search.includes("now=1") });
                }}
              />
            ) : (
              <p className={`${helpCls} p-4`}>Loading your site…</p>
            )}
          </div>

          <aside aria-label="Theme settings" className="flex min-h-0 flex-1 flex-col border-t border-(--edge) md:w-96 md:flex-none md:border-l md:border-t-0">
            {theme && content && targets ? (
              <TabsPrimitive.Root value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
                <TabsPrimitive.List aria-label="What to change" className="m-2 flex gap-0.5">
                  {Object.entries(TABS).map(([id, label]) => (
                    <TabsPrimitive.Trigger
                      key={id}
                      value={id}
                      className={cn(
                        "rounded-md px-2.5 py-1 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        tab === id ? "bg-primary-fill font-medium text-primary-foreground" : "text-ink-muted hover:text-ink",
                      )}
                    >
                      {label}
                    </TabsPrimitive.Trigger>
                  ))}
                </TabsPrimitive.List>
                <div key={loads} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                  <TabsPrimitive.Content value="colors" className="mt-1">
                    <ColorsPanel startingTheme={theme.startingTheme} content={content} notes={theme.notes} mode={mode} onMode={setMode} onChange={change} />
                  </TabsPrimitive.Content>
                  <TabsPrimitive.Content value="type" className="mt-1">
                    <TypePanel content={content} onChange={change} />
                  </TabsPrimitive.Content>
                  <TabsPrimitive.Content value="layout" className="mt-1">
                    <LayoutPanel content={content} siteParts={theme.siteParts} kinds={kinds} onChange={change} />
                  </TabsPrimitive.Content>
                  <TabsPrimitive.Content value="art" className="mt-1">
                    <ArtPanel tenantId={theme.tenantId} content={content} siteBrand={theme.siteBrand} images={images} onImages={setImages} onChange={change} />
                  </TabsPrimitive.Content>
                  <TabsPrimitive.Content value="links" className="mt-1">
                    <LinksPanel content={content} siteBrand={theme.siteBrand} targets={targets} onChange={change} />
                  </TabsPrimitive.Content>
                  <TabsPrimitive.Content value="code" className="mt-1">
                    <CodePanel content={content} onChange={change} />
                  </TabsPrimitive.Content>
                </div>
              </TabsPrimitive.Root>
            ) : (
              <p className={`${helpCls} flex-1 p-4`}>Loading…</p>
            )}

            <div className="space-y-2 border-t border-(--edge) p-3">
              {notes.length > 0 ? (
                <details className="text-xs">
                  <summary className="cursor-pointer text-ink">
                    {notes.length === 1 ? "1 thing to check" : `${notes.length} things to check`}
                  </summary>
                  <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto">
                    {notes.map((note, i) => (
                      <li key={i} className={note.level === "removed" ? "text-ink-danger" : "text-ink-muted"}>
                        <span className="inline-block font-medium first-letter:uppercase">{note.part}:</span> {note.message}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <button
                type="button"
                className={`${primaryBtn} w-full`}
                disabled={!theme || busy}
                onClick={() =>
                  void act(
                    () => themeApi(`/${themeId}/publish`, { body: { revision: revision.current } }),
                    `Published. Your site now uses ${theme!.name}.`,
                  )
                }
              >
                {theme?.live ? "Publish changes" : "Publish to your site"}
              </button>
              <div className="flex gap-2">
                {theme?.live ? (
                  <button
                    type="button"
                    className={smallBtn}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => themeApi("/site", { body: { action: "undo", tenantId: theme.tenantId } }),
                        "Undone. Your site is back to how it was.",
                      )
                    }
                  >
                    Undo last publish
                  </button>
                ) : null}
                {theme && theme.versions.length > 1 ? (
                  <select
                    aria-label="Restore an earlier version"
                    className={`${fieldCls} min-w-0 flex-1 py-1 text-xs`}
                    value=""
                    disabled={busy}
                    onChange={(event) => {
                      const versionId = event.target.value;
                      if (versionId) void act(() => themeApi("/site", { body: { action: "restore", versionId } }), "Restored.");
                    }}
                  >
                    <option value="">Restore an earlier version…</option>
                    {theme.versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {new Date(v.at).toLocaleString()} {v.by === "ai" ? "(your AI)" : ""}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
              <p className={helpCls}>Visitors see nothing new until you publish.</p>
            </div>
          </aside>
        </div>
      </DialogContent>
    </Dialog>
  );
}
