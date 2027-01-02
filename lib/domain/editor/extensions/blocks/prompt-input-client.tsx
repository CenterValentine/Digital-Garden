import { Node, mergeAttributes, type Editor } from "@tiptap/core";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { hasLiveTurn, viewCount } from "@/lib/domain/ai/conversation-mirror";
import { createBlockNodeView } from "@/lib/domain/blocks/node-view-factory";
import { useChatUnreadStore } from "@/state/chat-unread-store";
import { promptInputAttrSpec, type PromptInputAttrs } from "./prompt-input";

// Client half of the chat block; the server half is ./prompt-input.
//
// The React component is imported on first render, not at module load: it
// mounts ChatPanel, which reaches back into the editor package (the import
// cycle note-window-client.tsx avoids the same way) and is heavy for notes
// that hold no chat.

export interface PromptInputOptions {
  /** The note this editor is showing — the content a new chat belongs to. */
  getHostContentId: (() => string | undefined) | null;
}

type NodeViewModule = typeof import("@/components/content/editor/ChatWindowNodeView");
let nodeViewModule: Promise<NodeViewModule> | null = null;
function loadNodeView(): Promise<NodeViewModule> {
  nodeViewModule ??= import("@/components/content/editor/ChatWindowNodeView");
  return nodeViewModule;
}

/**
 * One mounted chat. It outlives the node view that shows it: the editor is
 * rebuilt whenever its collaboration connection sleeps or wakes, and linking a
 * new chat to the note is itself an edit that wakes it — so without this, the
 * first reply of every chat was thrown away halfway. A destroyed view parks
 * its chat; the view that replaces it takes the same DOM back.
 */
interface MountedChat {
  root: Root;
  mount: HTMLElement;
  /** Note and block, or null when the block has no id to be recognised by. */
  key: string | null;
  conversationId: string | null;
  renderSeq: number;
  /** Scroll offsets by element; a detached element forgets its own. */
  scroll: Map<Element, number>;
}

type ChatBlockDom = HTMLElement & {
  __chat?: MountedChat;
  __cleanup?: () => void;
};

const PARK_MS = 3_000;
const parkedChats = new Set<MountedChat>();

function createChat(): MountedChat {
  const mount = document.createElement("div");
  // `block-chat-window-mount` is on node-view-factory's stopEvent allowlist,
  // so ProseMirror leaves typing and clicks in the chat alone. `not-prose`
  // keeps the note's typography off the transcript.
  mount.className = "block-chat-window-mount not-prose";
  const scroll = new Map<Element, number>();
  mount.addEventListener(
    "scroll",
    (e) => {
      if (e.target instanceof Element) scroll.set(e.target, e.target.scrollTop);
    },
    { capture: true, passive: true },
  );
  return {
    root: createRoot(mount),
    mount,
    key: null,
    conversationId: null,
    renderSeq: 0,
    scroll,
  };
}

function park(chat: MountedChat) {
  parkedChats.add(chat);
  const expire = () => {
    if (!parkedChats.has(chat)) return;
    // The user left the note mid-reply. Let the chat finish and save it;
    // coming back in the meantime finds it still going. Unless another view is
    // showing it, the sidebar marks the reply unread.
    if (chat.conversationId && hasLiveTurn(chat.conversationId)) {
      if (viewCount(chat.conversationId) <= 1) {
        useChatUnreadStore.getState().markUnread(chat.conversationId);
      }
      setTimeout(expire, PARK_MS);
      return;
    }
    parkedChats.delete(chat);
    chat.root.unmount();
  };
  // Never synchronously: React forbids unmounting a root while another is
  // rendering, and ProseMirror can destroy this view from inside a commit.
  setTimeout(expire, chat.key ? PARK_MS : 0);
}

function takeParked(key: string | null): MountedChat | null {
  if (!key) return null;
  for (const chat of parkedChats) {
    if (chat.key !== key) continue;
    parkedChats.delete(chat);
    if (chat.conversationId) {
      useChatUnreadStore.getState().markRead(chat.conversationId);
    }
    return chat;
  }
  return null;
}

function renderChatWindow(
  attrs: PromptInputAttrs,
  contentDom: HTMLElement,
  editor: Editor,
  getPos: () => number | undefined,
  options: PromptInputOptions,
) {
  const dom = contentDom as ChatBlockDom;
  const hostId = options.getHostContentId?.();
  const key = hostId && attrs.blockId ? `${hostId}:${attrs.blockId}` : null;
  let chat = dom.__chat;
  if (!chat) {
    chat = takeParked(key) ?? createChat();
    contentDom.appendChild(chat.mount);
    const offsets = Array.from(chat.scroll);
    // Once the editor has put this view in the page; offsets don't hold before.
    requestAnimationFrame(() => {
      for (const [el, top] of offsets) el.scrollTop = top;
    });
    dom.__chat = chat;
    dom.__cleanup = () => {
      const closing = dom.__chat;
      delete dom.__chat;
      if (closing) park(closing);
    };
  }
  chat.key = key;
  chat.conversationId = attrs.conversationId;

  // A render that resolves late must not overwrite a newer one.
  const current = chat;
  const seq = ++current.renderSeq;
  void loadNodeView().then(({ ChatWindowNodeView }) => {
    if (current.renderSeq !== seq || dom.__chat !== current) return;
    current.root.render(
      createElement(ChatWindowNodeView, {
        attrs,
        editor,
        getPos,
        getHostContentId: options.getHostContentId,
      }),
    );
  });
}

export const PromptInput = Node.create<PromptInputOptions>({
  name: "promptInput",
  group: "block",
  atom: true,

  addOptions() {
    return { getHostContentId: null };
  },

  addAttributes() {
    return promptInputAttrSpec();
  },

  parseHTML() {
    return [{ tag: 'div[data-block-type="promptInput"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        class: "block-prompt-input",
        "data-block-type": "promptInput",
      }),
    ];
  },

  addNodeView() {
    const getOptions = () => this.options;
    return createBlockNodeView({
      blockType: "promptInput",
      label: "Chat",
      iconName: "MessageSquare",
      atom: true,
      renderContent(node, contentDom, editor, getPos) {
        renderChatWindow(node.attrs as PromptInputAttrs, contentDom, editor, getPos, getOptions());
      },
      updateContent(node, contentDom, editor, getPos) {
        renderChatWindow(node.attrs as PromptInputAttrs, contentDom, editor, getPos, getOptions());
        return true;
      },
    });
  },
});
