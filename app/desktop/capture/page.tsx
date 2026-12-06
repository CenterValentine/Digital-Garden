"use client";

/**
 * Quick capture (DESKTOP-APP-PLAN M2). The desktop app shows this page in a
 * small always-on-top window on a global hotkey (desktop/src/main/capture.ts);
 * ⌘↩ appends what was typed to today's daily note, Esc hides the window.
 *
 * The window is kept warm between uses: the shell sends `native:capture-shown`
 * each time it reappears, and the page refocuses. In a plain browser the page
 * still works; saving just doesn't close anything.
 *
 * Writes go through the existing routes (lib/domain/desktop/capture.ts): resolve
 * today's note, then the collab-safe append. Nothing here touches note content
 * directly.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { markdownToTiptap } from "@/lib/domain/content/markdown";
import { buildCaptureDoc, isBlankCapture, localDateTime } from "@/lib/domain/desktop/capture";
import { onNativeShellMessage, postToNativeShell } from "@/lib/native-shell/client";

type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "error"; message: string }
  | { kind: "signed-out" };

export default function QuickCapturePage() {
  const [text, setText] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const close = useCallback((result: "saved" | "cancelled") => {
    postToNativeShell({ type: "web:capture-close", result });
  }, []);

  // Each time the shell shows the window again: focus, and drop a stale message.
  useEffect(() => {
    textareaRef.current?.focus();
    return onNativeShellMessage((message) => {
      if (message.type !== "native:capture-shown") return;
      setStatus((current) => (current.kind === "saving" ? current : { kind: "idle" }));
      textareaRef.current?.focus();
    });
  }, []);

  const save = useCallback(async () => {
    if (status.kind === "saving") return;
    if (isBlankCapture(text)) {
      close("cancelled");
      return;
    }
    setStatus({ kind: "saving" });
    try {
      const now = new Date();
      const resolved = await fetch("/api/periodic-notes/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "daily", localDateTime: localDateTime(now) }),
      });
      if (resolved.status === 401) {
        setStatus({ kind: "signed-out" });
        return;
      }
      const resolvedBody = (await resolved.json().catch(() => null)) as
        | { success: true; data: { id: string } }
        | { success: false; error?: { message?: string } }
        | null;
      if (!resolved.ok || !resolvedBody?.success) {
        // `"error" in`, not `!success`: the repo's tsconfig isn't strict, so the
        // boolean discriminant doesn't narrow there.
        const message = resolvedBody && "error" in resolvedBody ? resolvedBody.error?.message : undefined;
        setStatus({ kind: "error", message: message ?? "Couldn't find today's note." });
        return;
      }

      const appended = await fetch(`/api/content/content/${resolvedBody.data.id}/append`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: buildCaptureDoc(text, now, markdownToTiptap) }),
      });
      if (!appended.ok) {
        const body = (await appended.json().catch(() => null)) as { error?: string } | null;
        setStatus({ kind: "error", message: body?.error ?? "Couldn't save the capture." });
        return;
      }

      setText("");
      setStatus({ kind: "saved" });
      close("saved");
    } catch {
      setStatus({ kind: "error", message: "Couldn't reach Digital Garden. Check your connection." });
    }
  }, [close, status.kind, text]);

  return (
    <main className="flex h-screen flex-col gap-2 bg-background p-3 text-foreground">
      <textarea
        ref={textareaRef}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void save();
          } else if (event.key === "Escape") {
            event.preventDefault();
            close("cancelled");
          }
        }}
        placeholder="Capture to today's note…  (Markdown works)"
        aria-label="Quick capture"
        className="min-h-0 flex-1 resize-none rounded-md border border-black/10 bg-transparent p-2 text-sm outline-none focus:border-black/25 dark:border-white/10 dark:focus:border-white/25"
      />
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span role="status" aria-live="polite">
          {status.kind === "saving" && "Saving…"}
          {status.kind === "saved" && "Saved to today's note."}
          {status.kind === "error" && <span className="text-red-600 dark:text-red-400">{status.message}</span>}
          {status.kind === "signed-out" && (
            <span className="text-red-600 dark:text-red-400">Sign in to Digital Garden first.</span>
          )}
        </span>
        <span>
          <kbd>⌘↩</kbd> save · <kbd>Esc</kbd> close
        </span>
      </div>
    </main>
  );
}
