"use client";

/**
 * A site's theme: pick a built-in one, or make your own. Built-in themes can't
 * be changed; yours open in the Design dialog.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { errorCls, fieldCls, helpCls, labelCls, linkBtn, primaryBtn, secondaryBtn } from "@/extensions/publishing/components/form-styles";
import { cn } from "@/lib/core/utils";
import type { PageKind } from "@/lib/domain/publishing/themes/parts";
import { STARTING_THEMES } from "@/lib/domain/publishing/themes/starting";
import { THEME_IDS, type ThemeId } from "@/lib/domain/publishing/themes/types";
import { useSettingsStore } from "@/state/settings-store";
import { errorText, themeApi, type ThemeDetail, type ThemeList } from "./design/client";
import { DesignDialog } from "./design/DesignDialog";

interface Colors {
  bg: string;
  title: string;
  link: string;
}

/** A theme's own light and dark, so the choice can be seen. */
function Swatch({ light, dark }: { light: Colors; dark: Colors }) {
  return (
    <span aria-hidden className="flex h-9 w-full flex-none overflow-hidden rounded-md border border-(--edge)/50">
      {[light, dark].map((colors, i) => (
        <span key={i} className="flex flex-1 flex-col justify-center gap-1 px-1" style={{ background: colors.bg }}>
          <span className="h-1 rounded-full" style={{ background: colors.title }} />
          <span className="h-1 w-3/4 rounded-full" style={{ background: colors.link }} />
        </span>
      ))}
    </span>
  );
}

const tile = "relative flex cursor-pointer flex-col items-start gap-2 rounded-lg border p-2.5 text-left";
const badge = "rounded-full border border-current px-1.5 text-[11px] text-ink-brand";

export function SiteThemes({
  tenantId,
  kinds,
  openOnArrival = false,
}: {
  tenantId: string;
  kinds?: readonly PageKind[];
  /** Came here from the Publishing panel's "Design". */
  openOnArrival?: boolean;
}) {
  const [list, setList] = useState<ThemeList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [designing, setDesigning] = useState<string | null>(null);
  const [form, setForm] = useState<{ from: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const arrived = useRef(false);

  const reload = useCallback(
    () =>
      themeApi<ThemeList>(`?tenantId=${tenantId}`)
        .then((next) => {
          setList(next);
          if (openOnArrival && !arrived.current) {
            arrived.current = true;
            root.current?.scrollIntoView({ block: "start" });
            if (next.liveThemeId) setDesigning(next.liveThemeId);
            else if (next.themes.length === 0) setForm({ from: `builtIn:${next.builtIn}`, name: "" });
          }
        })
        .catch((err) => setError(errorText(err))),
    [tenantId, openOnArrival],
  );
  useEffect(() => {
    void reload();
  }, [reload]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const chooseBuiltIn = (theme: ThemeId) =>
    void run(async () => {
      await themeApi("/site", { body: { action: "built-in", tenantId, theme } });
      await useSettingsStore.getState().fetchFromBackend();
      toast.success(`Your site now uses ${STARTING_THEMES[theme].name}.`);
    });

  const create = () =>
    void run(async () => {
      const [kind, id] = form!.from.split(":");
      const made = await themeApi<ThemeDetail>("", {
        body: { tenantId, name: form!.name, from: kind === "builtIn" ? { builtIn: id } : { themeId: id } },
      });
      setForm(null);
      setDesigning(made.id);
    });

  return (
    <div ref={root} className="space-y-4 px-4 py-3">
      {error ? <p role="alert" className={errorCls}>{error}</p> : null}

      <fieldset disabled={busy}>
        <legend className={labelCls}>Built-in themes</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {THEME_IDS.map((id) => {
            const theme = STARTING_THEMES[id];
            const on = !!list && !list.liveThemeId && list.builtIn === id;
            return (
              <div key={id} className="flex flex-col items-start gap-1">
                <label
                  className={cn(
                    // `relative` keeps the hidden radio inside its tile: without it, focusing
                    // one scrolls the page's outer frame and the settings vanish.
                    tile,
                    "w-full flex-1 focus-within:ring-2 focus-within:ring-primary",
                    on ? "border-primary" : "border-(--edge)/50 hover:border-(--edge)",
                  )}
                >
                  <input type="radio" name={`theme-${tenantId}`} className="sr-only" checked={on} onChange={() => chooseBuiltIn(id)} />
                  <Swatch light={theme.light} dark={theme.dark} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{theme.name}</span>
                    <span className={cn(helpCls, "block")}>{theme.description}</span>
                  </span>
                </label>
                <button type="button" className={linkBtn} onClick={() => setForm({ from: `builtIn:${id}`, name: "" })}>
                  Make a copy to change it
                </button>
              </div>
            );
          })}
        </div>
      </fieldset>

      <section aria-labelledby={`own-${tenantId}`}>
        <h3 id={`own-${tenantId}`} className="text-sm font-semibold text-ink">Make your own theme</h3>
        <p className={cn(helpCls, "mb-2")}>
          Start from any theme, give it a name, then change its colors, type, layout, art and CSS while you watch your own
          pages. You can make several. Or ask your AI, connected to your garden, to design one for you.
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          {list?.themes.map((theme) => (
            <button
              key={theme.id}
              type="button"
              className={cn(
                tile,
                "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
                theme.live ? "border-primary" : "border-(--edge)/50 hover:border-(--edge)",
              )}
              onClick={() => setDesigning(theme.id)}
            >
              <Swatch light={theme.swatch.light} dark={theme.swatch.dark} />
              <span className="flex w-full items-center gap-2">
                <span className="min-w-0 truncate text-sm font-medium text-ink">{theme.name}</span>
                {theme.live ? <span className={badge}>On your site</span> : null}
              </span>
              <span className={helpCls}>From {STARTING_THEMES[theme.startingTheme].name}. Click to design.</span>
            </button>
          ))}
          <button
            type="button"
            aria-expanded={!!form}
            className={cn(
              tile,
              "min-h-28 items-center justify-center border-dashed border-(--edge) text-ink hover:bg-wash-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            )}
            onClick={() => setForm({ from: `builtIn:${list?.builtIn ?? "classic"}`, name: "" })}
          >
            <Plus className="h-5 w-5" aria-hidden />
            <span className="text-sm font-medium">New theme</span>
          </button>
        </div>
      </section>

      {form ? (
        <form
          className="space-y-2 rounded-lg border border-(--edge) p-3"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block">
              <span className={labelCls}>Start from</span>
              <select className={fieldCls} value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })}>
                <optgroup label="Built in">
                  {THEME_IDS.map((id) => <option key={id} value={`builtIn:${id}`}>{STARTING_THEMES[id].name}</option>)}
                </optgroup>
                {list?.themes.length ? (
                  <optgroup label="Your themes">
                    {list.themes.map((t) => <option key={t.id} value={`theme:${t.id}`}>{t.name}</option>)}
                  </optgroup>
                ) : null}
                {list?.copyableElsewhere.length ? (
                  <optgroup label="From your other sites">
                    {list.copyableElsewhere.map((t) => <option key={t.id} value={`theme:${t.id}`}>{t.name} ({t.site})</option>)}
                  </optgroup>
                ) : null}
              </select>
            </label>
            <label className="block">
              <span className={labelCls}>Name</span>
              <input
                // Opened on purpose, so the name is ready to type.
                autoFocus
                required
                maxLength={80}
                placeholder="My theme"
                className={fieldCls}
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </label>
          </div>
          <div className="flex gap-2">
            <button type="submit" className={primaryBtn} disabled={busy || !form.name.trim()}>Create and design</button>
            <button type="button" className={secondaryBtn} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      ) : null}

      {designing ? (
        <DesignDialog
          themeId={designing}
          kinds={kinds}
          onClose={() => {
            setDesigning(null);
            void reload();
          }}
        />
      ) : null}
    </div>
  );
}
