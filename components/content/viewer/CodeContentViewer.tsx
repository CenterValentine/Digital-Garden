"use client";

/**
 * Code and HTML items, opened in the main panel: CodeMirror 6 with autosave.
 *
 * Before this, both types fell through MainPanelContent's chain to the NOTE
 * editor — a blank "Start writing…" page over a file that had content — so a
 * Live Demo's files (index.html, styles.css, app.js) were invisible in DG.
 *
 * Saving follows the note editor's optimistic-concurrency contract over the raw
 * text (lib/domain/content/text-body-hash.ts): every PATCH carries the hash the
 * viewer last loaded, and a 409 means someone else (an AI's garden_demo_edit,
 * another tab) changed the file first. The viewer then stops and asks — it
 * never overwrites an edit it didn't see.
 *
 * Freshness without polling: when the tab regains focus and nothing is unsaved,
 * the viewer re-reads the item (an AI may have edited it meanwhile).
 *
 * HTML outside a demo gets a sandboxed preview (scripts run, but on an opaque
 * origin with no access to DG). Inside a demo a page's preview is the demo's
 * own draft address — linked CSS/JS only resolve there — so the toolbar links
 * to the demo instead of showing a half-styled page.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import CodeMirror, { EditorView, keymap, type Extension } from "@uiw/react-codemirror";
import { html as htmlLanguage } from "@codemirror/lang-html";
import { css as cssLanguage } from "@codemirror/lang-css";
import { javascript as javascriptLanguage } from "@codemirror/lang-javascript";
import { json as jsonLanguage } from "@codemirror/lang-json";
import { markdown as markdownLanguage } from "@codemirror/lang-markdown";
import { Code2, Eye, Globe, WandSparkles } from "lucide-react";
import { toast } from "sonner";
import { useResolvedTheme } from "@/lib/features/theme/useResolvedTheme";
import { textBodyHash } from "@/lib/domain/content/text-body-hash";
import { formatCode, formatParserFor } from "@/lib/domain/content/format-code";
import { useContentStore } from "@/state/content-store";

export type CodeContentKind = "code" | "html";

export interface CodeContentViewerProps {
  contentId: string;
  title: string;
  kind: CodeContentKind;
  /** The text as loaded (code item's code / HTML item's html). */
  text: string;
  /** Code items' language ("css", "javascript", …); HTML items ignore it. */
  language?: string | null;
  /** The server's hash of `text`; computed locally when absent. */
  bodyHash?: string | null;
  /** The Live Demo this file belongs to, if any. */
  enclosingDemo?: { id: string; title: string } | null;
}

type SaveState = "saved" | "dirty" | "saving" | "conflict" | "error";

const SAVE_DEBOUNCE_MS = 1200;

/** The CodeMirror language for a code item's language (or, failing that, its file name). */
export function codeMirrorLanguage(kind: CodeContentKind, language: string | null | undefined, title: string): Extension[] {
  if (kind === "html") return [htmlLanguage()];
  const lang = (language || title.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase();
  switch (lang) {
    case "html":
    case "htm":
    case "svg":
    case "xml":
      return [htmlLanguage()];
    case "css":
    case "scss":
    case "less":
      return [cssLanguage()];
    case "javascript":
    case "js":
    case "mjs":
    case "cjs":
      return [javascriptLanguage()];
    case "jsx":
      return [javascriptLanguage({ jsx: true })];
    case "typescript":
    case "ts":
      return [javascriptLanguage({ typescript: true })];
    case "tsx":
      return [javascriptLanguage({ jsx: true, typescript: true })];
    case "json":
    case "webmanifest":
      return [jsonLanguage()];
    case "markdown":
    case "md":
      return [markdownLanguage()];
    default:
      return [];
  }
}

interface LoadedText {
  text: string;
  hash: string;
}

async function loadLatest(contentId: string, kind: CodeContentKind): Promise<LoadedText> {
  const response = await fetch(`/api/content/content/${contentId}`, { credentials: "include", cache: "no-store" });
  if (!response.ok) throw new Error(`couldn't load the file (${response.status})`);
  const body = (await response.json()) as {
    data?: { code?: { code: string; bodyHash?: string }; html?: { html: string; bodyHash?: string } };
  };
  const text = kind === "html" ? body.data?.html?.html : body.data?.code?.code;
  if (typeof text !== "string") throw new Error("the item has no text");
  const hash = (kind === "html" ? body.data?.html?.bodyHash : body.data?.code?.bodyHash) ?? (await textBodyHash(text));
  return { text, hash };
}

export default function CodeContentViewer({
  contentId,
  title,
  kind,
  text,
  language,
  bodyHash,
  enclosingDemo,
}: CodeContentViewerProps) {
  const theme = useResolvedTheme();
  const [value, setValue] = useState(text);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [mode, setMode] = useState<"code" | "preview">("code");

  // What the server holds, as far as this viewer knows. Refs: saves read them
  // after awaits, and the unmount flush reads them after the component is gone.
  const baseHashRef = useRef<string | null>(bodyHash ?? null);
  const savedTextRef = useRef(text);
  const valueRef = useRef(text);
  const saveStateRef = useRef<SaveState>("saved");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const setState = useCallback((next: SaveState) => {
    saveStateRef.current = next;
    setSaveState(next);
  }, []);

  useEffect(() => {
    if (baseHashRef.current) return;
    let cancelled = false;
    void textBodyHash(savedTextRef.current).then((hash) => {
      if (!cancelled && !baseHashRef.current) baseHashRef.current = hash;
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const save = useCallback(
    async (options: { keepalive?: boolean } = {}) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const snapshot = valueRef.current;
      if (snapshot === savedTextRef.current) {
        if (saveStateRef.current === "dirty") setState("saved");
        return;
      }
      if (saveStateRef.current === "conflict" || saveStateRef.current === "saving") return;
      setState("saving");
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (baseHashRef.current) headers["X-Body-Hash"] = baseHashRef.current;
        const response = await fetch(`/api/content/content/${contentId}`, {
          method: "PATCH",
          credentials: "include",
          headers,
          body: JSON.stringify(kind === "html" ? { html: snapshot } : { code: snapshot }),
          keepalive: options.keepalive,
        });
        if (response.status === 409) {
          setState("conflict");
          return;
        }
        if (!response.ok) throw new Error(`save failed (${response.status})`);
        savedTextRef.current = snapshot;
        baseHashRef.current = await textBodyHash(snapshot);
        setSaveError(null);
        // Typing during the save leaves more to save.
        if (valueRef.current !== snapshot) {
          setState("dirty");
          timerRef.current = setTimeout(() => void save(), SAVE_DEBOUNCE_MS);
        } else {
          setState("saved");
        }
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : "save failed");
        setState("error");
      }
    },
    [contentId, kind, setState],
  );

  const handleChange = useCallback(
    (next: string) => {
      valueRef.current = next;
      setValue(next);
      if (saveStateRef.current === "conflict") return;
      if (saveStateRef.current !== "saving") setState(next === savedTextRef.current ? "saved" : "dirty");
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => void save(), SAVE_DEBOUNCE_MS);
    },
    [save, setState],
  );

  // Leaving the file (or the page) mid-debounce still saves.
  useEffect(() => {
    const flush = () => {
      if (valueRef.current !== savedTextRef.current && saveStateRef.current !== "conflict") {
        void save({ keepalive: true });
      }
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [save]);

  // Back on the tab with nothing unsaved: pick up edits made elsewhere.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible" || saveStateRef.current !== "saved") return;
      void loadLatest(contentId, kind)
        .then((latest) => {
          if (saveStateRef.current !== "saved" || latest.hash === baseHashRef.current) return;
          savedTextRef.current = latest.text;
          valueRef.current = latest.text;
          baseHashRef.current = latest.hash;
          setValue(latest.text);
        })
        .catch(() => undefined);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [contentId, kind]);

  const takeTheirs = useCallback(async () => {
    try {
      const latest = await loadLatest(contentId, kind);
      savedTextRef.current = latest.text;
      valueRef.current = latest.text;
      baseHashRef.current = latest.hash;
      setValue(latest.text);
      setSaveError(null);
      setState("saved");
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "couldn't load the latest version");
    }
  }, [contentId, kind, setState]);

  const keepMine = useCallback(async () => {
    try {
      const latest = await loadLatest(contentId, kind);
      // Re-base on what the server holds now, then save this text over it.
      savedTextRef.current = latest.text;
      baseHashRef.current = latest.hash;
      setState("dirty");
      await save();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "couldn't save");
      setState("error");
    }
  }, [contentId, kind, save, setState]);

  // Format (Prettier). The result is dispatched as an ordinary editor change, so
  // Cmd+Z undoes it and the usual debounce saves it — no separate save path.
  const viewRef = useRef<EditorView | null>(null);
  const [formatting, setFormatting] = useState(false);
  const formatParser = formatParserFor(kind, language, title);
  const formatNow = useCallback(async () => {
    const view = viewRef.current;
    if (!view || !formatParser || saveStateRef.current === "conflict") return;
    const before = view.state.doc.toString();
    setFormatting(true);
    try {
      const formatted = await formatCode(before, formatParser);
      // Typed during the await: don't overwrite it with a format of older text.
      if (view.state.doc.toString() !== before || formatted === before) return;
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: formatted } });
    } catch (error) {
      const message = error instanceof Error ? error.message.split("\n")[0] : "unknown error";
      toast.error(`Couldn't format: ${message}`);
    } finally {
      setFormatting(false);
    }
  }, [formatParser]);
  const formatRef = useRef(formatNow);
  useEffect(() => {
    formatRef.current = formatNow;
  }, [formatNow]);

  const extensions = useMemo(
    () => [
      ...codeMirrorLanguage(kind, language, title),
      EditorView.lineWrapping,
      // VS Code's Format Document shortcut.
      keymap.of([{ key: "Shift-Alt-f", run: () => (void formatRef.current(), true) }]),
    ],
    [kind, language, title],
  );

  const inDemo = Boolean(enclosingDemo);
  const canPreview = kind === "html" && !inDemo;

  const openDemo = () => {
    if (!enclosingDemo) return;
    useContentStore.getState().setSelectedContentId(enclosingDemo.id, { title: enclosingDemo.title, contentType: "demo" });
  };

  const statusLabel: Record<SaveState, string> = {
    saved: "Saved",
    dirty: "Unsaved",
    saving: "Saving…",
    conflict: "Changed elsewhere",
    error: "Not saved",
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="code-content-viewer">
      <div className="flex items-center gap-2 border-b border-black/10 px-3 py-1.5 text-xs dark:border-white/10">
        <span className="truncate font-medium text-gray-700 dark:text-gray-200" title={title}>
          {title}
        </span>
        <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px] uppercase text-gray-500 dark:bg-white/10 dark:text-gray-400">
          {kind === "html" ? "html" : language || "text"}
        </span>
        <span
          className={
            saveState === "conflict" || saveState === "error"
              ? "text-amber-600 dark:text-amber-400"
              : "text-gray-500 dark:text-gray-400"
          }
          aria-live="polite"
        >
          {statusLabel[saveState]}
        </span>
        <div className="ml-auto flex items-center gap-1">
          {formatParser && mode === "code" && (
            <button
              type="button"
              onClick={() => void formatNow()}
              disabled={formatting || saveState === "conflict"}
              className="flex items-center gap-1 rounded border border-black/10 px-2 py-0.5 hover:bg-black/5 disabled:opacity-50 dark:border-white/15 dark:hover:bg-white/10"
              title="Format the file with Prettier (⇧⌥F). Undo with ⌘Z."
            >
              <WandSparkles className="h-3.5 w-3.5" /> {formatting ? "Formatting…" : "Format"}
            </button>
          )}
          {canPreview && (
            <div className="flex overflow-hidden rounded border border-black/10 dark:border-white/15">
              <button
                type="button"
                onClick={() => setMode("code")}
                className={`flex items-center gap-1 px-2 py-0.5 ${mode === "code" ? "bg-black/10 dark:bg-white/15" : ""}`}
                aria-pressed={mode === "code"}
              >
                <Code2 className="h-3.5 w-3.5" /> Code
              </button>
              <button
                type="button"
                onClick={() => setMode("preview")}
                className={`flex items-center gap-1 px-2 py-0.5 ${mode === "preview" ? "bg-black/10 dark:bg-white/15" : ""}`}
                aria-pressed={mode === "preview"}
              >
                <Eye className="h-3.5 w-3.5" /> Preview
              </button>
            </div>
          )}
          {enclosingDemo && (
            <button
              type="button"
              onClick={openDemo}
              className="flex items-center gap-1 rounded border border-black/10 px-2 py-0.5 hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
              title={`Open the Live Demo "${enclosingDemo.title}" to preview the whole site`}
            >
              <Globe className="h-3.5 w-3.5" /> Open demo
            </button>
          )}
        </div>
      </div>

      {saveState === "conflict" && (
        <div className="flex items-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <span>This file changed somewhere else since you opened it. Your edits aren&apos;t saved.</span>
          <button type="button" onClick={() => void takeTheirs()} className="underline">
            Load latest
          </button>
          <button type="button" onClick={() => void keepMine()} className="underline">
            Keep mine
          </button>
        </div>
      )}
      {saveState === "error" && saveError && (
        <div className="flex items-center gap-3 border-b border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          <span>{saveError}</span>
          <button type="button" onClick={() => void save()} className="underline">
            Retry
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        {mode === "preview" && canPreview ? (
          <iframe
            title={`Preview of ${title}`}
            srcDoc={value}
            // Scripts run, but on an opaque origin: no cookies, no DG session, no parent access.
            sandbox="allow-scripts"
            className="h-full w-full border-0 bg-white"
          />
        ) : (
          <CodeMirror
            value={value}
            onChange={handleChange}
            onCreateEditor={(view) => {
              viewRef.current = view;
            }}
            extensions={extensions}
            theme={theme === "dark" ? "dark" : "light"}
            height="100%"
            className="h-full text-[13px]"
            basicSetup={{ foldGutter: true, highlightActiveLine: true }}
          />
        )}
      </div>
    </div>
  );
}
