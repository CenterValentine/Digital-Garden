import "server-only";

/**
 * File tools over MCP (MCP-DATABASE-REACH-PLAN §2.4, §2.7): notes, code,
 * uploads, folders and typed blocks. Every note write goes through
 * `writeNoteContent` (through the Y.Doc, with the conversion backup);
 * creation goes through `createNoteFromMarkdown`; blocks go through the
 * same catalog and builder chat's `insert_block` uses.
 */

import { holdingContentTypes, holdingTypesPhrase } from "@/lib/domain/content/containers";
import type { JSONContent } from "@tiptap/core";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { logger } from "@/lib/core/logger";
import { PAYLOAD_STAMP_SELECT, contentUpdatedAt } from "@/lib/domain/content/content-updated-at";
import { createNoteFromMarkdown } from "@/lib/domain/content/create-note";
import { markdownToTiptapResult } from "@/lib/domain/content/markdown";
import { extractSearchTextFromCode, extractSearchTextFromTipTap } from "@/lib/domain/content/search-text";
import { buildNoteEditTarget } from "@/lib/domain/collaboration/note-edit-ops";
import { buildEditFacts, EDIT_META_KEY } from "../cards/edit-review";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { validateExternalUrl } from "@/lib/domain/content/external-validation";
import { NoteEditRefused, writeNoteContent } from "@/lib/domain/content/write-note-content";
import { linkifyWikiRefsInTiptap } from "@/lib/domain/editor/wiki-link-refs";
import { sanitizeTipTapJsonWithExtensions } from "@/lib/domain/editor/unsupported-content";
import { getBlockDefinition } from "@/lib/domain/blocks/registry";
import { buildBlockNode, describeInsertBlock, findBlocksInDoc, getInsertBlockCatalog } from "@/lib/domain/ai/tools/editor-tools";
import { findOrCreateFolder } from "@/lib/domain/ai/documents";
import { storeNewFile } from "@/lib/domain/content/store-file";
import { findEnclosingDemo } from "@/lib/domain/content/demo-nesting.server";
import { WEB_PAGE_OUTSIDE_DEMO_NOTICE, looksLikeWebPage } from "@/extensions/live-demos/lib/ai-guidance";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";

export const UPLOAD_BASE64_MAX_BYTES = 2 * 1024 * 1024;
const UPLOAD_URL_MAX_BYTES = 25 * 1024 * 1024;
const UPLOAD_URL_TIMEOUT_MS = 30_000;

/** Notes hold content too (containers.ts, 2026-12-02); the wording follows the table. */
const PARENT_REFUSAL = `That parent is not reachable with this token, or can't hold content (it must be ${holdingTypesPhrase()}).`;

async function ownedNode(scope: McpScope, id: string, types?: string[]) {
  if (!(await scope.nodeInScope(id))) return null;
  const node = await prisma.contentNode.findFirst({
    where: { id, ownerId: scope.userId, deletedAt: null, ...(types ? { contentType: { in: types as never[] } } : {}) },
    select: { id: true, title: true, contentType: true, parentId: true, updatedAt: true, ...PAYLOAD_STAMP_SELECT },
  });
  // The compare-and-set stamp is the CONTENT stamp (payload rows included),
  // not the node row: a collaborative save never touches the node row, so a
  // replace keyed on it would pass for a second writer after a live edit.
  return node ? { ...node, updatedAt: contentUpdatedAt(node) } : null;
}

/** The content stamp after a write, for the result. */
async function stampAfter(id: string): Promise<string | null> {
  const node = await prisma.contentNode.findUnique({ where: { id }, select: { updatedAt: true, ...PAYLOAD_STAMP_SELECT } });
  return node ? contentUpdatedAt(node).toISOString() : null;
}

async function resolveParentFolder(scope: McpScope, parentId: string | undefined): Promise<{ id: string } | { refusal: string }> {
  const candidate = parentId ?? (await scope.soleRootFolder());
  if (!candidate) {
    return {
      refusal:
        "parentId is required: this token reaches more than one folder, and new items are never created at the garden root. Use garden_list_tree to pick the folder where the user keeps this kind of thing.",
    };
  }
  const folder = await ownedNode(scope, candidate, holdingContentTypes());
  if (!folder) return { refusal: PARENT_REFUSAL };
  return { id: folder.id };
}

/**
 * A web page written OUTSIDE a Live Demo gets a result that opens with where
 * it belongs. Results are live even when a client cached an old tool list
 * (and its descriptions), so this reaches every AI. The write still happens.
 */
async function webPageNotice(parentId: string | null, page: Parameters<typeof looksLikeWebPage>[0]): Promise<string | null> {
  if (!looksLikeWebPage(page)) return null;
  if (await findEnclosingDemo(parentId)) return null;
  return WEB_PAGE_OUTSIDE_DEMO_NOTICE;
}

function okWithNotice(notice: string | null, text: string, structured: Record<string, unknown>): McpToolResult {
  return notice ? ok(`${notice}\n\n${text}`, { ...structured, belongsInLiveDemo: true, notice }) : ok(text, structured);
}

// ── notes ───────────────────────────────────────────────────────────────

export async function writeNote(
  scope: McpScope,
  input: { id?: string; title?: string; parentId?: string; content: string; mode?: "append" | "replace"; expectUpdatedAt?: string }
): Promise<McpToolResult> {
  try {
    if (!input.id) {
      const title = input.title?.trim();
      if (!title) return refuse("title is required to create a note.");
      const parent = await resolveParentFolder(scope, input.parentId);
      if ("refusal" in parent) return refuse(parent.refusal);
      const created = await createNoteFromMarkdown({ ownerId: scope.userId, title, parentId: parent.id, markdown: input.content });
      return ok(
        `Created "${title}" (${created.id}) in folder ${parent.id}.${created.degraded ? " Some markdown could not be parsed as rich text and was kept as plain paragraphs." : ""}`,
        { id: created.id, slug: created.slug, parentId: parent.id, created: true, degraded: created.degraded }
      );
    }

    // Any owned item, not only notes: a database, folder, file or chat has
    // a sidecar notes panel keyed by its own id (the app's "Add notes").
    // The in-app chat tool learned this the hard way — a `["note"]` filter
    // was the "you can't update this chat's notes" bug — and the MCP copy
    // carried the same filter until the owner's first database smoke.
    const node = await ownedNode(scope, input.id);
    if (!node) return refuse("That item is not reachable with this token.");
    const slot = node.contentType === "note" ? "" : ` (the notes panel of this ${node.contentType})`;
    const mode = input.mode ?? "append";
    if (mode === "replace") {
      if (!input.expectUpdatedAt) {
        return refuse(`replace requires expectUpdatedAt — the note's updatedAt you last read. It is currently ${node.updatedAt.toISOString()}. Read the note first, or use append.`, { updatedAt: node.updatedAt.toISOString() });
      }
      if (new Date(input.expectUpdatedAt).getTime() !== node.updatedAt.getTime()) {
        return refuse(`The note changed since you read it (now ${node.updatedAt.toISOString()}). Re-read it and retry, or append instead.`, { updatedAt: node.updatedAt.toISOString(), stale: true });
      }
    }
    const conversion = markdownToTiptapResult(input.content);
    const json = linkifyWikiRefsInTiptap(conversion.json);
    try {
      const result = await writeNoteContent({ contentId: node.id, ownerId: scope.userId, mode, content: json, destructiveApproved: false });
      const updatedAt = await stampAfter(node.id);
      const receipt = ok(
        `${mode === "append" ? "Appended to" : "Replaced"} "${node.title}"${slot} (${node.id}) via ${result.route}: ${result.blocksBefore} → ${result.blocksAfter} blocks, ${result.charsBefore} → ${result.charsAfter} chars. Now updatedAt ${updatedAt}.${result.mayBeMaskedInOpenEditor ? " The note is open in an editor that may not show this until it reloads." : ""}${conversion.degraded ? " Some markdown was kept as plain paragraphs." : ""}`,
        { id: node.id, contentType: node.contentType, slot: node.contentType === "note" ? "note" : "notesPanel", mode, route: result.route, blocksBefore: result.blocksBefore, blocksAfter: result.blocksAfter, updatedAt, degraded: conversion.degraded }
      );
      // The edit review card's facts (MCP-APPS-PLAN §2.3). `_meta` only: the model
      // never reads the history version or the fingerprint. A notes panel (not a
      // note) has no Revert — its history is not recorded.
      if (node.contentType !== "note") return receipt;
      const canRevert = typeof result.historyVersion === "number" && result.snapshot !== null;
      const expectedText = canRevert
        ? extractSearchTextFromTipTap(buildNoteEditTarget(result.snapshot as JSONContent, { mode, content: json }).target)
        : undefined;
      return {
        ...receipt,
        _meta: {
          [EDIT_META_KEY]: buildEditFacts({
            version: result.historyVersion,
            mode,
            at: new Date(),
            expectedText,
            blocksBefore: result.blocksBefore,
            blocksAfter: result.blocksAfter,
            charsBefore: result.charsBefore,
            charsAfter: result.charsAfter,
          }),
        },
      };
    } catch (error) {
      if (error instanceof NoteEditRefused) {
        return refuse(`${error.message} Over MCP a destructive rewrite is never approved automatically: append instead, or ask the user to make the change in the app.`, { refusedBy: "shrink-guard" });
      }
      throw error;
    }
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:write_note_caught", summary: "garden_write_note failed", error });
    return internalError("garden_write_note", error, Object.keys(input));
  }
}

// ── code ────────────────────────────────────────────────────────────────

export async function writeCode(
  scope: McpScope,
  input: { id?: string; parentId?: string; title?: string; language?: string; code: string; expectUpdatedAt?: string }
): Promise<McpToolResult> {
  try {
    const language = (input.language ?? "plaintext").trim().slice(0, 50);
    const searchText = extractSearchTextFromCode(input.code, language);
    if (input.id) {
      const node = await ownedNode(scope, input.id, ["code"]);
      if (!node) return refuse("That code node is not reachable with this token, or is not a code node.");
      if (!input.expectUpdatedAt) {
        return refuse(`expectUpdatedAt is required when overwriting; it is currently ${node.updatedAt.toISOString()}.`, { updatedAt: node.updatedAt.toISOString() });
      }
      if (new Date(input.expectUpdatedAt).getTime() !== node.updatedAt.getTime()) {
        return refuse(`The node changed since you read it (now ${node.updatedAt.toISOString()}). Re-read and retry.`, { updatedAt: node.updatedAt.toISOString(), stale: true });
      }
      await prisma.$transaction([
        prisma.codePayload.update({ where: { contentId: node.id }, data: { code: input.code, ...(input.language ? { language } : {}), searchText } }),
        prisma.contentNode.update({ where: { id: node.id }, data: { updatedAt: new Date() } }),
      ]);
      const updatedAt = await stampAfter(node.id);
      const notice = await webPageNotice(node.parentId, { language, text: input.code });
      return okWithNotice(notice, `Overwrote "${node.title}" (${node.id}), ${input.code.length} chars. Now updatedAt ${updatedAt}.`, { id: node.id, updatedAt });
    }
    const title = input.title?.trim();
    if (!title) return refuse("title is required to create a code node.");
    const parent = await resolveParentFolder(scope, input.parentId);
    if ("refusal" in parent) return refuse(parent.refusal);
    const slug = await generateUniqueSlug(title, scope.userId);
    const node = await prisma.contentNode.create({
      data: {
        ownerId: scope.userId,
        title,
        slug,
        contentType: "code",
        parentId: parent.id,
        codePayload: { create: { code: input.code, language, searchText, metadata: {} as Prisma.InputJsonValue } },
      },
      select: { id: true },
    });
    const notice = await webPageNotice(parent.id, { language, text: input.code });
    return okWithNotice(notice, `Created code node "${title}" (${node.id}) in folder ${parent.id}.`, { id: node.id, parentId: parent.id, created: true });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:write_code_caught", summary: "garden_write_code failed", error });
    return internalError("garden_write_code", error, Object.keys(input));
  }
}

// ── folders ─────────────────────────────────────────────────────────────

export async function createFolder(scope: McpScope, input: { parentId: string; title: string }): Promise<McpToolResult> {
  try {
    const parent = await ownedNode(scope, input.parentId, holdingContentTypes());
    if (!parent) return refuse(PARENT_REFUSAL);
    const result = await findOrCreateFolder(scope.userId, input.title.trim(), parent.id);
    return ok(`${result.created ? "Created" : "Found existing"} folder "${input.title.trim()}" (${result.contentNodeId}) in ${parent.title}.`, {
      id: result.contentNodeId,
      created: result.created,
      parentId: parent.id,
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:create_folder_caught", summary: "garden_create_folder failed", error });
    return internalError("garden_create_folder", error, Object.keys(input));
  }
}

// ── uploads ─────────────────────────────────────────────────────────────

async function fetchBytes(url: string): Promise<{ buffer: Buffer; mimeType: string | null } | { refusal: string }> {
  const check = validateExternalUrl(url);
  if (!check.valid) return { refusal: `sourceUrl refused: ${check.error ?? "not a fetchable public URL"}.` };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPLOAD_URL_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: "follow" });
    if (!res.ok) return { refusal: `sourceUrl returned HTTP ${res.status}.` };
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > UPLOAD_URL_MAX_BYTES) return { refusal: `sourceUrl is ${length} bytes; the limit is ${UPLOAD_URL_MAX_BYTES}.` };
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    if (!reader) return { refusal: "sourceUrl returned no body." };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > UPLOAD_URL_MAX_BYTES) {
        await reader.cancel();
        return { refusal: `sourceUrl exceeds ${UPLOAD_URL_MAX_BYTES} bytes.` };
      }
      chunks.push(value);
    }
    return { buffer: Buffer.concat(chunks), mimeType: res.headers.get("content-type")?.split(";")[0]?.trim() ?? null };
  } catch (error) {
    return { refusal: `sourceUrl could not be fetched: ${error instanceof Error ? error.message : "unknown error"}.` };
  } finally {
    clearTimeout(timer);
  }
}

export async function uploadFile(
  scope: McpScope,
  input: { parentId: string; filename: string; mimeType: string; base64?: string; sourceUrl?: string; overwriteContentId?: string }
): Promise<McpToolResult> {
  try {
    if (!input.base64 && !input.sourceUrl) return refuse("Give either base64 or sourceUrl.");
    if (input.base64 && input.sourceUrl) return refuse("Give base64 OR sourceUrl, not both.");
    const parent = await ownedNode(scope, input.parentId, holdingContentTypes());
    if (!parent) return refuse(PARENT_REFUSAL);

    let buffer: Buffer;
    let mimeType = input.mimeType;
    if (input.base64) {
      buffer = Buffer.from(input.base64, "base64");
      if (buffer.length === 0) return refuse("base64 decoded to zero bytes.");
      if (buffer.length > UPLOAD_BASE64_MAX_BYTES) {
        return refuse(`base64 decodes to ${buffer.length} bytes; the limit is ${UPLOAD_BASE64_MAX_BYTES}. Use sourceUrl for larger files.`);
      }
    } else {
      const fetched = await fetchBytes(input.sourceUrl as string);
      if ("refusal" in fetched) return refuse(fetched.refusal);
      buffer = fetched.buffer;
      if (!mimeType && fetched.mimeType) mimeType = fetched.mimeType;
    }

    if (input.overwriteContentId) {
      const target = await ownedNode(scope, input.overwriteContentId, ["file"]);
      if (!target) return refuse("overwriteContentId is not a reachable file node.");
      const { overwriteFileNode } = await import("@/lib/features/content/overwrite-file");
      await overwriteFileNode(scope.userId, target.id, { buffer, fileName: input.filename, mimeType });
      return ok(`Overwrote file "${target.title}" (${target.id}) with ${buffer.length} bytes; every reference follows.`, { id: target.id, overwritten: true, bytes: buffer.length });
    }

    // One store path for every server-side uploader (store-file.ts) — Finder uses it too.
    const stored = await storeNewFile({ userId: scope.userId, parentId: parent.id, fileName: input.filename, mimeType, buffer });
    const notice = await webPageNotice(parent.id, { filename: input.filename, mimeType, text: buffer.subarray(0, 512).toString("utf8") });
    return okWithNotice(notice, `Uploaded "${input.filename}" (${stored.id}, ${buffer.length} bytes, ${mimeType}) into ${parent.title}.${stored.extractedChars > 0 ? ` ${stored.extractedChars} chars of text extracted for search.` : ""}`, {
      id: stored.id,
      parentId: parent.id,
      bytes: buffer.length,
      mimeType,
      extractedChars: stored.extractedChars,
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:upload_file_caught", summary: "garden_upload_file failed", error });
    return internalError("garden_upload_file", error, Object.keys(input));
  }
}

// ── typed blocks ────────────────────────────────────────────────────────

async function loadNoteDoc(scope: McpScope, noteId: string) {
  const node = await ownedNode(scope, noteId, ["note"]);
  if (!node) return null;
  const payload = await prisma.notePayload.findUnique({ where: { contentId: noteId }, select: { tiptapJson: true } });
  const doc = (payload?.tiptapJson as JSONContent | undefined) ?? { type: "doc", content: [] };
  return { node, doc };
}

/** The block catalog text, for the server instructions and the outline. */
/**
 * Block names only. The attribute catalog is ~20,000 characters: it made one
 * tool a fifth of the whole listing, paid for in every chat, so the model asks
 * for the one block it is about to write (`blockGuide`).
 */
export function blockTypeNames(): string {
  return getInsertBlockCatalog().blocks.map((b) => b.type).join(", ");
}

/** Containers whose children are stacked blocks: the ones MCP's markdown `content` can fill. */
const MARKDOWN_CONTAINERS = ["accordion", "cardPanel", "listContainer"];

/** One block's purpose and attributes, in MCP's terms (chat's `content` array does not exist here). */
export function blockGuide(blockType: string): string | null {
  const def = getInsertBlockCatalog().blocks.find((b) => b.type === blockType);
  if (!def) return null;
  const line = describeInsertBlock(def).replace(/^- /, "").replace(/ \[container:[^\]]*\]$/, "");
  return MARKDOWN_CONTAINERS.includes(blockType) ? `${line}. Takes markdown in content.` : line;
}

export async function insertBlock(
  scope: McpScope,
  input: { noteId?: string; blockType: string; attrs?: Record<string, unknown>; content?: string; afterBlockId?: string }
): Promise<McpToolResult> {
  try {
    if (!input.noteId) {
      const guide = blockGuide(input.blockType);
      if (!guide) return refuse(`Unknown block type "${input.blockType}". Choose one of: ${blockTypeNames()}.`);
      return ok(`${guide}\n\nNothing was inserted. Call again with noteId and attrs; attributes you leave out use defaults.`, { blockType: input.blockType, inserted: false });
    }
    const loaded = await loadNoteDoc(scope, input.noteId);
    if (!loaded) return refuse("That note is not reachable with this token, or is not a note.");
    const catalog = getInsertBlockCatalog();
    const built = buildBlockNode({ blockType: input.blockType, attrs: input.attrs }, catalog.blocks, 0);
    if ("error" in built) return refuse(built.error);
    const node = built.node;
    if (input.content?.trim()) {
      // Block+ containers stack their children; markdown becomes those children.
      if (Array.isArray(node.content) && !["column", "blockColumn", "tabPanel"].includes(String(node.content[0]?.type))) {
        node.content = markdownToTiptapResult(input.content).json.content ?? [];
      } else if (Array.isArray(node.content)) {
        return refuse(`"${input.blockType}" lays its content out in columns or tabs; insert it empty, then write into it from the app. Content is accepted for accordion, cardPanel and listContainer.`);
      } else {
        return refuse(`"${input.blockType}" does not hold content; put its text in attrs.`);
      }
    }
    const doc: JSONContent = { ...loaded.doc, content: [...(loaded.doc.content ?? [])] };
    let placed = "at the end";
    if (input.afterBlockId) {
      const idx = (doc.content ?? []).findIndex((n) => (n.attrs as Record<string, unknown> | undefined)?.blockId === input.afterBlockId);
      if (idx >= 0) {
        doc.content!.splice(idx + 1, 0, node);
        placed = `after block ${input.afterBlockId}`;
      } else {
        doc.content!.push(node);
        placed = `at the end (block ${input.afterBlockId} is not a top-level block)`;
      }
    } else {
      doc.content!.push(node);
    }
    const sanitized = sanitizeTipTapJsonWithExtensions(doc, catalog.extensions).json;
    // A structural insert on a document we just read: the shrink guard is
    // for prose rewrites, and an insert can only grow the note.
    const result = await writeNoteContent({ contentId: loaded.node.id, ownerId: scope.userId, mode: "replace", content: sanitized, destructiveApproved: true });
    const blockId = (node.attrs as Record<string, unknown> | undefined)?.blockId;
    return ok(`Inserted ${input.blockType} ${placed} in "${loaded.node.title}" via ${result.route}. Block id: ${String(blockId)}.`, {
      noteId: loaded.node.id,
      blockId,
      blockType: input.blockType,
      route: result.route,
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:insert_block_caught", summary: "garden_insert_block failed", error });
    return internalError("garden_insert_block", error, Object.keys(input));
  }
}

export async function updateBlock(
  scope: McpScope,
  input: { noteId: string; blockId: string; attrs: Record<string, unknown> }
): Promise<McpToolResult> {
  try {
    const loaded = await loadNoteDoc(scope, input.noteId);
    if (!loaded) return refuse("That note is not reachable with this token, or is not a note.");
    const existing = findBlocksInDoc(loaded.doc).find((b) => b.blockId === input.blockId);
    if (!existing) return refuse(`No block with id ${input.blockId} in this note. Read it with parts: ["outline"] to see block ids.`);
    const def = getBlockDefinition(existing.blockType);
    if (!def) return refuse(`Block type "${existing.blockType}" is not editable.`);
    const validKeys = new Set(Object.keys(def.attrsSchema.shape));
    const unknown = Object.keys(input.attrs).filter((k) => !validKeys.has(k) || k === "blockId" || k === "blockType");
    if (unknown.length > 0) return refuse(`Unknown attribute(s) for "${existing.blockType}": ${unknown.join(", ")}. Valid: ${[...validKeys].filter((k) => k !== "blockId" && k !== "blockType").join(", ")}.`);
    let merged: Record<string, unknown>;
    try {
      merged = def.attrsSchema.parse({ ...existing.attrs, ...input.attrs, blockId: existing.blockId, blockType: existing.blockType }) as Record<string, unknown>;
    } catch (err) {
      return refuse(`Invalid attributes for "${existing.blockType}": ${err instanceof Error ? err.message : String(err)}`);
    }
    const patch = (n: JSONContent): JSONContent => {
      if ((n.attrs as Record<string, unknown> | undefined)?.blockId === input.blockId) return { ...n, attrs: merged };
      return n.content ? { ...n, content: n.content.map(patch) } : n;
    };
    const doc = patch(loaded.doc);
    const result = await writeNoteContent({ contentId: loaded.node.id, ownerId: scope.userId, mode: "replace", content: doc, destructiveApproved: true });
    return ok(`Updated ${existing.blockType} ${input.blockId} in "${loaded.node.title}" via ${result.route}.`, { noteId: loaded.node.id, blockId: input.blockId, route: result.route });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:update_block_caught", summary: "garden_update_block failed", error });
    return internalError("garden_update_block", error, Object.keys(input));
  }
}
