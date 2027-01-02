/**
 * Chat block (`/prompt`, `/chat`) — a window onto an AI chat, inside a note.
 *
 * A new block is an empty composer: the first message creates the chat, filed
 * under the note like any side chat. It can instead show an existing chat.
 * Either way the block only points at the conversation (`conversationId`);
 * messages live with the chat, so the same chat in the sidebar, the full page
 * and several notes is one chat.
 *
 * The node is still called `promptInput`. It used to be a prompt field with a
 * Generate button that nothing ever answered; keeping the name means every
 * existing block became a chat without a migration, and a collaboration
 * server that predates this change drops the new attrs instead of rewriting
 * an unknown node to `unsupportedBlock`.
 *
 * Server-safe: no React, no DOM. The client node view is in
 * prompt-input-client.tsx; both share promptInputAttrSpec().
 */

import { Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import type { DOMOutputSpec } from "@tiptap/pm/model";
import { z } from "zod";
import { createBlockSchema } from "@/lib/domain/blocks/schema";
import { registerBlock } from "@/lib/domain/blocks/registry";
import { blockIdAttr, dataAttr } from "@/lib/domain/blocks/data-attr";

export const CHAT_BLOCK_DEFAULT_HEIGHT = 420;

const { schema: promptInputSchema, defaults: promptInputDefaults } =
  createBlockSchema("promptInput", {
    conversationId: z
      .string()
      .nullable()
      .default(null)
      .describe("Conversation id being shown; null = a new chat"),
    chatTitle: z
      .string()
      .default("")
      .describe("Cached title of the chat (self-healing label)"),
    height: z
      .number()
      .int()
      .min(240)
      .max(1200)
      .default(CHAT_BLOCK_DEFAULT_HEIGHT)
      .describe("Height in px; the conversation scrolls inside it"),
    label: z.string().default("").describe("Label shown above a saved answer"),
    prompt: z
      .string()
      .default("")
      .describe("Opening message, placed in the composer of a new chat (not sent)"),
    response: z.string().default("").describe("Saved answer, shown on the published page"),
  });

export type PromptInputAttrs = z.infer<typeof promptInputSchema>;

registerBlock({
  type: "promptInput",
  ttsSkip: true, // a live chat — not narratable prose
  label: "Chat",
  description: "Start an AI chat in this note, or show an existing one",
  aiHint:
    "A live AI chat embedded in the note. Only insert when the user explicitly " +
    "wants a chat in the document. Optionally set `prompt` to an opening message: " +
    "it is placed in the composer for the user to send. Never set conversationId.",
  iconName: "MessageSquare",
  family: "form",
  group: "input",
  contentModel: null,
  atom: true,
  attrsSchema: promptInputSchema,
  defaultAttrs: promptInputDefaults(),
  slashCommand: "/prompt",
  searchTerms: ["chat", "prompt", "ai", "ask", "conversation", "assistant", "mirror", "window"],
  hiddenFields: ["conversationId", "chatTitle", "label", "prompt", "response"],
});

/** One attr spec for the client and server nodes, so they cannot drift. */
export function promptInputAttrSpec(): Record<string, unknown> {
  return {
    blockId: blockIdAttr,
    blockType: { default: "promptInput" },
    conversationId: dataAttr<string | null>("conversationId", { default: null }),
    chatTitle: dataAttr("chatTitle"),
    height: dataAttr<number>("height", {
      default: CHAT_BLOCK_DEFAULT_HEIGHT,
      parseAs: "number",
    }),
    label: dataAttr("label"),
    prompt: dataAttr("prompt"),
    response: dataAttr("response"),
  };
}

export const ServerPromptInput = Node.create({
  name: "promptInput",
  group: "block",
  atom: true,

  addAttributes() {
    return promptInputAttrSpec();
  },

  parseHTML() {
    return [{ tag: 'div[data-block-type="promptInput"]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const label = String(node.attrs.label ?? "");
    const prompt = String(node.attrs.prompt ?? "");
    const response = String(node.attrs.response ?? "");
    // A visitor never sees the chat: it is the author's private conversation.
    // Only a saved question and answer is rendered, as static text.
    if (!response) {
      return ["div", mergeAttributes(HTMLAttributes, { class: "block-prompt-input", "data-block-type": "promptInput", "data-form-empty": "true" })];
    }
    const outerAttrs = mergeAttributes(HTMLAttributes, { class: "block-prompt-input block-form-rendered", "data-block-type": "promptInput" });
    const children: DOMOutputSpec[] = [];
    if (label) children.push(["div", { class: "block-form-label" }, label]);
    if (prompt) children.push(["div", { class: "block-prompt-input-prompt" }, prompt]);
    children.push(["div", { class: "block-prompt-input-response" }, response]);
    return ["div", outerAttrs, ...children] as DOMOutputSpec;
  },
});

/**
 * The public seam (see public-safe-body.ts): the chat's id and title, and a
 * message typed but not sent, are the author's. A published page keeps only a
 * saved question and answer.
 */
export function publicSafeChatBlocks(node: JSONContent): JSONContent {
  if (node.type === "promptInput") {
    const { label, prompt, response } = (node.attrs ?? {}) as Record<string, unknown>;
    return response
      ? { type: "promptInput", attrs: { label, prompt, response } }
      : { type: "promptInput" };
  }
  if (!Array.isArray(node.content)) return node;
  return { ...node, content: node.content.map(publicSafeChatBlocks) };
}
