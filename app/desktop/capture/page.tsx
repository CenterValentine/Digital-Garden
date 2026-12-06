"use client";

/**
 * Quick capture (DESKTOP-APP-PLAN M2). The desktop app shows this page in a
 * small always-on-top window on a global hotkey (desktop/src/main/capture.ts).
 *
 *   • Text (Markdown) and screen clips go to a TARGET: today's daily note by
 *     default, or any note picked with the app's own ContentTreePicker (the
 *     Move to Note flavor: notes only, "+ New Note" on folders, named from the
 *     first line). The last pick is remembered on this device; "Today" switches
 *     back. (Owner decisions, 2026-12-05.)
 *   • Clip runs macOS's region selector in the shell; the image arrives as
 *     `native:capture-clip`, is uploaded as referenced content in the target
 *     note's folder (uploadImage, like a pasted image), and is appended as an
 *     image block after the text.
 *   • ⌘↩ saves through the existing collab-safe append route; Esc hides.
 *
 * The window is kept warm between uses: the shell sends `native:capture-shown`
 * each time it reappears. In a plain browser the page still works for text.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Camera, CalendarDays, ChevronDown, FileText, X } from "lucide-react";
import {
  ContentTreePicker,
  useWorkspaceViewOptions,
  type PickerTarget,
} from "@/components/content/pickers/ContentTreePicker";
import { markdownToTiptap } from "@/lib/domain/content/markdown";
import {
  TODAY_TARGET,
  buildCaptureDoc,
  isBlankCapture,
  localDateTime,
  parseStoredTarget,
  suggestNoteTitle,
  type CaptureImage,
  type CaptureTarget,
} from "@/lib/domain/desktop/capture";
import { uploadImage } from "@/lib/domain/editor/hooks/use-image-upload";
import { nativeShellHas, onNativeShellMessage, postToNativeShell } from "@/lib/native-shell/client";

const TARGET_KEY = "dg.desktop.capture.target";
const NOTE_ONLY = new Set(["note"]);
/** Window heights the page asks the shell for: normal, and with the picker open. */
const BASE_HEIGHT = 260;
const PICKER_HEIGHT = 560;

type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string }
  | { kind: "signed-out" };

interface Clip {
  file: File;
  previewUrl: string;
}

const noSubscription = () => () => {};

/** Another window (or tab) changing the remembered target. */
function subscribeStoredTarget(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

function readStoredTarget(): string | null {
  try {
    return window.localStorage.getItem(TARGET_KEY);
  } catch {
    return null;
  }
}

function dataUrlToFile(dataUrl: string): File | null {
  const match = /^data:(image\/(png|jpeg));base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  const bytes = Uint8Array.from(atob(match[3]!), (c) => c.charCodeAt(0));
  const ext = match[2] === "jpeg" ? "jpg" : "png";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return new File([bytes], `Screen clip ${stamp}.${ext}`, { type: match[1] });
}

export default function QuickCapturePage() {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  // The remembered target is read from localStorage as an external store (server
  // snapshot null → Today, so hydration matches); `override` holds this session's
  // pick even when storage is unavailable.
  const stored = useSyncExternalStore(subscribeStoredTarget, readStoredTarget, () => null);
  const [override, setOverride] = useState<CaptureTarget | null>(null);
  const target: CaptureTarget = override ?? parseStoredTarget(stored);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [clips, setClips] = useState<Clip[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // State, not a ref: the picker is anchored to it during render.
  const [chipEl, setChipEl] = useState<HTMLButtonElement | null>(null);
  const { views, defaultViewId } = useWorkspaceViewOptions();
  const canClip = useSyncExternalStore(noSubscription, () => nativeShellHas("screen-clip"), () => false);

  const setTarget = useCallback((next: CaptureTarget) => {
    setOverride(next);
    try {
      window.localStorage.setItem(TARGET_KEY, JSON.stringify(next));
    } catch {
      // not remembered across launches; still used now
    }
  }, []);

  const close = useCallback((result: "saved" | "cancelled") => {
    postToNativeShell({ type: "web:capture-close", result });
  }, []);

  const addClip = useCallback((file: File) => {
    setClips((current) => [...current, { file, previewUrl: URL.createObjectURL(file) }]);
  }, []);

  const clearClips = useCallback(() => {
    setClips((current) => {
      current.forEach((c) => URL.revokeObjectURL(c.previewUrl));
      return [];
    });
  }, []);

  // Shell → page: shown again (refocus, drop a stale message) and clips arriving.
  useEffect(() => {
    textareaRef.current?.focus();
    return onNativeShellMessage((message) => {
      if (message.type === "native:capture-shown") {
        setStatus((current) => (current.kind === "saving" ? current : { kind: "idle" }));
        textareaRef.current?.focus();
      } else if (message.type === "native:capture-clip") {
        const file = dataUrlToFile(message.dataUrl);
        if (file) addClip(file);
        textareaRef.current?.focus();
      }
    });
  }, [addClip]);

  const openPicker = useCallback(() => {
    postToNativeShell({ type: "web:capture-resize", height: PICKER_HEIGHT });
    setPickerOpen(true);
  }, []);

  const closePicker = useCallback(() => {
    setPickerOpen(false);
    postToNativeShell({ type: "web:capture-resize", height: BASE_HEIGHT });
    textareaRef.current?.focus();
  }, []);

  const pick = useCallback(
    (picked: PickerTarget) => {
      setTarget({ kind: "note", id: picked.id, title: picked.title || "Untitled" });
      closePicker();
    },
    [closePicker, setTarget],
  );

  const save = useCallback(async () => {
    if (status.kind === "saving") return;
    if (isBlankCapture(text) && clips.length === 0) {
      close("cancelled");
      return;
    }
    setStatus({ kind: "saving" });
    try {
      const now = new Date();

      // 1. Which note.
      let noteId: string;
      if (target.kind === "today") {
        const resolved = await fetch("/api/periodic-notes/resolve", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: "daily", localDateTime: localDateTime(now) }),
        });
        if (resolved.status === 401) {
          setStatus({ kind: "signed-out" });
          return;
        }
        const body = (await resolved.json().catch(() => null)) as
          | { success: true; data: { id: string } }
          | { success: false; error?: { message?: string } }
          | null;
        if (!resolved.ok || !body?.success) {
          // `"error" in`, not `!success`: the repo's tsconfig isn't strict, so the
          // boolean discriminant doesn't narrow there.
          const message = body && "error" in body ? body.error?.message : undefined;
          setStatus({ kind: "error", message: message ?? "Couldn't find today's note." });
          return;
        }
        noteId = body.data.id;
      } else {
        noteId = target.id;
      }

      // 2. Clips → referenced images in the note's own folder (like a pasted image).
      let images: CaptureImage[] = [];
      if (clips.length > 0) {
        const meta = await fetch(`/api/content/content/${noteId}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
        const parentId: string | null = meta?.data?.parentId ?? meta?.parentId ?? null;
        images = await Promise.all(clips.map((clip) => uploadImage(clip.file, parentId)));
      }

      // 3. Append through the collab-safe route.
      const appended = await fetch(`/api/content/content/${noteId}/append`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: buildCaptureDoc(text, now, markdownToTiptap, images) }),
      });
      if (appended.status === 404 && target.kind === "note") {
        setTarget(TODAY_TARGET);
        setStatus({ kind: "error", message: "That note no longer exists. Switched back to Today; save again." });
        return;
      }
      if (!appended.ok) {
        const body = (await appended.json().catch(() => null)) as { error?: string } | null;
        setStatus({ kind: "error", message: body?.error ?? "Couldn't save the capture." });
        return;
      }

      setText("");
      clearClips();
      setStatus({ kind: "saved" });
      close("saved");
    } catch (error) {
      setStatus({
        kind: "error",
        message: error instanceof Error && error.message ? error.message : "Couldn't reach Digital Garden.",
      });
    }
  }, [clearClips, clips, close, setTarget, status.kind, target, text]);

  const targetLabel = target.kind === "today" ? "Today's note" : target.title;

  return (
    <main className="flex h-full min-h-0 flex-col gap-2 p-3 text-foreground">
      <div className="flex shrink-0 items-center gap-2 text-xs">
        <span className="text-muted-foreground">To</span>
        <button
          ref={setChipEl}
          type="button"
          onClick={pickerOpen ? closePicker : openPicker}
          className="flex max-w-[16rem] items-center gap-1 rounded-md border border-black/10 px-2 py-1 hover:bg-black/5 dark:border-white/15 dark:hover:bg-white/10"
          title="Choose where this capture goes"
        >
          {target.kind === "today" ? (
            <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />
          ) : (
            <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />
          )}
          <span className="truncate">{targetLabel}</span>
          <ChevronDown className="h-3 w-3 shrink-0 opacity-60" aria-hidden />
        </button>
        {target.kind === "note" && (
          <button type="button" onClick={() => setTarget(TODAY_TARGET)} className="text-muted-foreground hover:underline">
            Today
          </button>
        )}
        <div className="flex-1" />
        {canClip && (
          <button
            type="button"
            onClick={() => postToNativeShell({ type: "web:capture-clip" })}
            className="flex items-center gap-1 rounded-md px-2 py-1 hover:bg-black/5 dark:hover:bg-white/10"
            title="Clip part of the screen"
          >
            <Camera className="h-3.5 w-3.5" aria-hidden /> Clip
          </button>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={status.kind === "saving"}
          className="rounded-md bg-indigo-600 px-2.5 py-1 font-medium text-white hover:bg-indigo-500 disabled:opacity-50"
        >
          {status.kind === "saving" ? "Saving…" : "Save ⌘↩"}
        </button>
      </div>

      <textarea
        ref={textareaRef}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void save();
          } else if (event.key === "Escape" && !pickerOpen) {
            event.preventDefault();
            close("cancelled");
          }
        }}
        placeholder="Capture… (Markdown works)"
        aria-label="Quick capture"
        className="min-h-0 flex-1 resize-none rounded-md border border-black/10 bg-transparent p-2 text-sm outline-none focus:border-black/25 dark:border-white/10 dark:focus:border-white/25"
      />

      {clips.length > 0 && (
        <div className="flex shrink-0 gap-2 overflow-x-auto">
          {clips.map((clip, index) => (
            <div key={clip.previewUrl} className="relative h-14 shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview, not a remote image */}
              <img src={clip.previewUrl} alt={`Screen clip ${index + 1}`} className="h-14 rounded border border-black/10 dark:border-white/15" />
              <button
                type="button"
                aria-label={`Remove screen clip ${index + 1}`}
                onClick={() =>
                  setClips((current) => {
                    URL.revokeObjectURL(clip.previewUrl);
                    return current.filter((c) => c !== clip);
                  })
                }
                className="absolute -right-1.5 -top-1.5 rounded-full bg-black/70 p-0.5 text-white"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="shrink-0 truncate text-xs text-muted-foreground" role="status" aria-live="polite">
        {status.kind === "saved" && "Saved."}
        {status.kind === "error" && <span className="text-red-600 dark:text-red-400">{status.message}</span>}
        {status.kind === "signed-out" && <span className="text-red-600 dark:text-red-400">Sign in to Digital Garden first.</span>}
      </div>

      {pickerOpen && chipEl && (
        <ContentTreePicker
          anchorEl={chipEl}
          onPick={pick}
          onClose={closePicker}
          quickCreate={{ defaultTitle: suggestNoteTitle(text), onCreated: pick }}
          views={views}
          defaultViewId={defaultViewId}
          eligibleTypes={NOTE_ONLY}
          searchPlaceholder="Capture to…"
        />
      )}
    </main>
  );
}
