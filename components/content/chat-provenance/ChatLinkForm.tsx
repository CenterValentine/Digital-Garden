"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import { classifyChatUrl, describeRefusal } from "@/lib/domain/chat-provenance/chat-url-pure";
import type { ChatVendor } from "@/lib/domain/chat-provenance/identity-pure";
import { useChatProvenanceStore } from "@/state/chat-provenance-store";

interface ChatLinkFormProps {
  contentId: string;
  vendor: ChatVendor;
  /** The app's name, for the one line of guidance. */
  appName: string;
  /** The link was saved: close the surface. */
  onDone: () => void;
  /** Back to the menu this form replaced. */
  onBack: () => void;
}

/**
 * "Link this chat…" (CHAT-PROVENANCE-PLAN L2): the owner pastes the chat's own
 * address and the chip learns to open it.
 *
 * It looks at the clipboard once, when it opens, and pre-fills only if what is
 * there is an allowed address, so the common path is: copy the chat's link in the
 * app, click the chip, press Link. The same allowlist that guards the server
 * guards this box (a share link is refused with the reason), and the server judges
 * the address again; nothing here is trusted. The address is never typed back
 * into the page or logged.
 */
export function ChatLinkForm({ contentId, vendor, appName, onDone, onBack }: ChatLinkFormProps) {
  const link = useChatProvenanceStore((state) => state.link);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [serverProblem, setServerProblem] = useState<string | null>(null);
  const inputId = useId();
  const noteId = useId();

  useEffect(() => {
    let alive = true;
    const read = navigator.clipboard?.readText?.bind(navigator.clipboard);
    if (!read) return;
    // A browser may ask permission, or refuse; either way the box simply stays empty.
    void read()
      .then((text) => {
        if (alive && classifyChatUrl(text)) setValue((current) => current || text.trim());
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const allowed = classifyChatUrl(value) !== null;
  const problem = serverProblem ?? describeRefusal(value);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!allowed || busy) return;
    setBusy(true);
    const result = await link(contentId, value.trim());
    setBusy(false);
    if (result.ok) onDone();
    else setServerProblem(result.message ?? "The link could not be saved.");
  };

  return (
    <form role="dialog" aria-label="Link this chat" className="dg-chat-link" onSubmit={(event) => void submit(event)}>
      <h4>Link this chat</h4>
      <p>
        {vendor === "codex" ? "In Codex press ⌘⌥L to copy the thread's link, then paste it here." : `Paste the ${appName} chat's own link.`} Share
        links are not accepted.
      </p>
      <input
        id={inputId}
        type="text"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        autoFocus
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setServerProblem(null);
        }}
        aria-label={`${appName} chat link`}
        aria-invalid={problem ? true : undefined}
        aria-describedby={noteId}
        placeholder={vendor === "codex" ? "codex://threads/…" : "https://…"}
      />
      <p id={noteId} role="status" className="dg-chat-problem">
        {problem}
      </p>
      <div className="dg-chat-link-actions">
        <button type="submit" className="dg-chat-btn dg-chat-btn-primary" disabled={!allowed || busy}>
          Link
        </button>
        <button type="button" className="dg-chat-btn" onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}
