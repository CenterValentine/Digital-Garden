"use client";

/**
 * ChatWindowNodeView — the React body of the chat block (`promptInput`).
 *
 * The chat itself is ChatPanel, the sidebar's own component, so everything a
 * side chat can do works here. This file owns what makes it a block: which
 * chat it shows (new, chosen, or gone), the header, and the frame.
 *
 * The block only points at a conversation. When the same chat is also open in
 * the sidebar or the full page, conversation-mirror.ts keeps them in step.
 *
 * Loaded ONLY via dynamic import from prompt-input-client.tsx. It renders in
 * its own React root, so no context from the app reaches it: anything ChatPanel
 * needs from a provider (react-dnd, for dropping tree items on the composer)
 * has to be supplied here.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Editor } from "@tiptap/core";
import { ExternalLink, FolderSearch, MessageSquare, SquarePen } from "lucide-react";
import { toast } from "sonner";

import { ChatPanel } from "@/components/content/ai/ChatPanel";
import { ConversationPicker } from "@/components/content/ai/ConversationPicker";
import { DndWrapper } from "@/components/content/DndWrapper";
import { GhostIconButton } from "@/components/content/editor/GhostIconButton";
import { renameConversation } from "@/lib/domain/ai/rename-conversation";
import { isUuid } from "@/lib/domain/content/uuid";
import type { PromptInputAttrs } from "@/lib/domain/editor/extensions/blocks/prompt-input";
import { openContentBeside } from "@/lib/features/content/open-beside";
import { useConversationCacheStore } from "@/state/conversation-cache-store";

export interface ChatWindowNodeViewProps {
  attrs: PromptInputAttrs;
  editor: Editor;
  getPos: () => number | undefined;
  getHostContentId: (() => string | undefined) | null;
}

/** A value read off the editor, kept current: a node view gets no re-render when it changes. */
function useEditorValue<T extends string | boolean | null>(editor: Editor, read: () => T): T {
  const subscribe = useCallback(
    (onChange: () => void) => {
      editor.on("transaction", onChange);
      editor.on("update", onChange); // what setEditable() emits
      return () => {
        editor.off("transaction", onChange);
        editor.off("update", onChange);
      };
    },
    [editor],
  );
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * False until the element first comes into view. A chat loads its
 * whole transcript on mount; a note can hold several, mostly off screen.
 */
function useSeen(ref: React.RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, seen]);
  return seen;
}

function ChatTitle({
  title,
  onRename,
}: {
  title: string;
  onRename: ((next: string) => void) | null;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const settledRef = useRef(false);

  const settle = (save: boolean) => {
    if (settledRef.current) return; // Enter and Escape also blur the field
    settledRef.current = true;
    const next = draft?.trim();
    setDraft(null);
    if (save && next && next !== title) onRename?.(next);
  };

  if (!onRename) return <span className="nw-title">{title}</span>;
  if (draft === null) {
    return (
      <button
        type="button"
        className="nw-title"
        title="Rename this chat"
        onClick={() => {
          settledRef.current = false;
          setDraft(title);
        }}
      >
        {title}
      </button>
    );
  }
  return (
    <input
      autoFocus
      aria-label="Chat name"
      value={draft}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => settle(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") settle(true);
        else if (e.key === "Escape") settle(false);
      }}
      className="nw-title w-full border-b border-primary bg-transparent focus:outline-none"
    />
  );
}

export function ChatWindowNodeView({
  attrs,
  editor,
  getPos,
  getHostContentId,
}: ChatWindowNodeViewProps) {
  const { blockId, chatTitle, label, prompt, response, height } = attrs;
  // A chat just created here, until the note has recorded it. The editor can
  // be swapped while the chat is being created, so the link is written by
  // whichever editor is there when it can be (the effect below).
  const [createdId, setCreatedId] = useState<string | null>(null);
  if (createdId && attrs.conversationId) setCreatedId(null);
  const conversationId = attrs.conversationId ?? createdId;
  const frameRef = useRef<HTMLDivElement | null>(null);
  const seen = useSeen(frameRef);
  const [pickerAnchor, setPickerAnchor] = useState<HTMLElement | null>(null);
  const [missingId, setMissingId] = useState<string | null>(null);

  const editable = useEditorValue(editor, () => !editor.isDestroyed && editor.isEditable);
  // Null in an editor that shows no saved note (a template, say), and while a
  // new note still has its placeholder id.
  const hostId = useEditorValue(editor, () => {
    const id = getHostContentId?.();
    return isUuid(id) ? id : null;
  });

  const updateAttrs = useCallback(
    (patch: Partial<PromptInputAttrs>, { undoable }: { undoable: boolean }) => {
      if (editor.isDestroyed || !editor.isEditable) return;
      const pos = getPos();
      const node = typeof pos === "number" ? editor.state.doc.nodeAt(pos) : null;
      if (typeof pos !== "number" || node?.type.name !== "promptInput") return;
      const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch });
      if (!undoable) tr.setMeta("addToHistory", false);
      editor.view.dispatch(tr);
    },
    [editor, getPos],
  );

  const reloadSidebarTabs = useCallback(() => {
    const { tabsByContent, loadTabs } = useConversationCacheStore.getState();
    if (hostId && tabsByContent[hostId]) void loadTabs(hostId, true);
  }, [hostId]);

  // The first message created the chat. Not undoable: ⌘Z in the note should
  // undo the user's writing, not disconnect the chat they are in.
  useEffect(() => {
    if (!createdId || !editable) return;
    updateAttrs(
      { conversationId: createdId, chatTitle: "", ...(response ? {} : { prompt: "" }) },
      { undoable: false },
    );
  }, [createdId, editable, updateAttrs, response]);

  const handleCreated = useCallback(
    (newId: string) => {
      setCreatedId(newId);
      reloadSidebarTabs();
    },
    [reloadSidebarTabs],
  );

  /** Place the chat in the file tree and have this note refer to it. */
  const fileUnderNote = useCallback(
    async (id: string): Promise<string | null> => {
      const res = await fetch(`/api/conversations/${encodeURIComponent(id)}/open-in-page`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        // A viewer who can't edit the note opens the chat without changing it.
        body: JSON.stringify(editable && hostId ? { noteId: hostId } : {}),
      });
      if (!res.ok) return null;
      const body = await res.json();
      window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
      return body?.data?.contentNodeId ?? null;
    },
    [editable, hostId],
  );

  const showChat = useCallback(
    (id: string | null, title: string) => {
      setPickerAnchor(null);
      setCreatedId(null);
      updateAttrs({ conversationId: id, chatTitle: title }, { undoable: true });
      if (!id) return;
      reloadSidebarTabs(); // choosing a chat also pins it to this note
      // The chat shows either way; saving the note writes the reference too.
      fileUnderNote(id).catch(() => {});
    },
    [updateAttrs, reloadSidebarTabs, fileUnderNote],
  );

  const handleTitle = useCallback(
    (title: string | null) => {
      if (title && title !== chatTitle) updateAttrs({ chatTitle: title }, { undoable: false });
    },
    [chatTitle, updateAttrs],
  );

  const handleRename = useCallback(
    async (next: string) => {
      if (!conversationId) return;
      updateAttrs({ chatTitle: next }, { undoable: false });
      try {
        await renameConversation(conversationId, next);
        reloadSidebarTabs();
      } catch {
        updateAttrs({ chatTitle }, { undoable: false });
        toast.error("Couldn't rename the chat");
      }
    },
    [conversationId, chatTitle, updateAttrs, reloadSidebarTabs],
  );

  const title = chatTitle || label || (conversationId ? "Untitled chat" : "New chat");

  const openFullView = useCallback(async () => {
    if (!conversationId) return;
    try {
      const nodeId = await fileUnderNote(conversationId);
      if (!nodeId) throw new Error("no content node");
      openContentBeside(nodeId, { title, contentType: "chat" });
    } catch {
      toast.error("Couldn't open the chat in full view");
    }
  }, [conversationId, title, fileUnderNote]);

  const missing = conversationId !== null && missingId === conversationId;

  let body: React.ReactNode;
  if (missing) {
    body = (
      <div className="nw-placeholder">
        {`This chat was deleted, or it belongs to someone else.${
          editable ? " Start a new one or choose another above." : ""
        }`}
      </div>
    );
  } else if (!hostId) {
    body = <div className="nw-placeholder">The chat starts when this block is in a saved note.</div>;
  } else if (!conversationId && !editable) {
    body = <div className="nw-placeholder">No chat here yet.</div>;
  } else if (seen) {
    body = (
      <DndWrapper>
        <ChatPanel
          surface="window"
          contentId={hostId}
          conversationId={conversationId}
          draftScope={`block:${blockId}`}
          initialInput={response ? "" : prompt}
          onTransientPromoted={handleCreated}
          onForked={(newId) => showChat(newId, "")}
          onTitleChanged={reloadSidebarTabs}
          onConversationTitle={handleTitle}
          onConversationMissing={setMissingId}
        />
      </DndWrapper>
    );
  }

  return (
    <div
      ref={frameRef}
      className="cw-frame"
      style={{ height: missing || !hostId ? undefined : height }}
      // Typing in the chat must not reach the note's shortcuts.
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="nw-header">
        <div className="nw-header-left">
          <MessageSquare className="h-4 w-4 shrink-0 text-ink-muted" />
          <ChatTitle
            key={conversationId ?? "new"}
            title={title}
            onRename={conversationId && !missing && editable ? (next) => void handleRename(next) : null}
          />
        </div>
        <div className="nw-actions">
          {editable && conversationId ? (
            <GhostIconButton label="New chat" onClick={() => showChat(null, "")}>
              <SquarePen className="h-3.5 w-3.5" />
            </GhostIconButton>
          ) : null}
          {editable && hostId ? (
            <GhostIconButton
              label="Show an existing chat"
              onClick={(e) => {
                const button = e.currentTarget;
                setPickerAnchor((open) => (open ? null : button));
              }}
            >
              <FolderSearch className="h-3.5 w-3.5" />
            </GhostIconButton>
          ) : null}
          {conversationId && !missing ? (
            <GhostIconButton label="Open full view" onClick={() => void openFullView()}>
              <ExternalLink className="h-3.5 w-3.5" />
            </GhostIconButton>
          ) : null}
        </div>
      </div>

      {pickerAnchor && hostId ? (
        <ConversationPicker
          anchorEl={pickerAnchor}
          contentNodeIds={[hostId]}
          onClose={() => setPickerAnchor(null)}
          onPick={(id, pickedTitle) => showChat(id, pickedTitle ?? "")}
        />
      ) : null}

      {response && !conversationId ? (
        <div className="cw-saved">
          {prompt ? <div className="cw-saved-prompt">{prompt}</div> : null}
          {response}
        </div>
      ) : null}

      <div className="cw-body">{body}</div>
    </div>
  );
}
