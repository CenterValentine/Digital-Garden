/**
 * Zotero — one-way sync, Zotero is the source of truth (RESEARCH-READER-PLAN.md §7.4).
 *
 * - Collections → folders under one "Zotero" folder (created once; the user
 *   may move or rename it — it's found again by id). A collection renamed in
 *   Zotero renames its folder; nothing here moves a folder the user moved.
 * - Items → Works (link nodes, `WorkMeta.zoteroKey`), in their first
 *   collection's folder. A Work the user already saved from search is
 *   recognised by identifier and adopted, not duplicated. Metadata follows
 *   Zotero on every sync; placement is set once.
 * - PDF attachments stored in Zotero → the Work reads them on demand
 *   (`copyUrl = zotero:attachment/<key>`, streamed by the copy route with the
 *   user's key; never stored here).
 * - Annotations → read-only `ReaderAnnotation`s (`source: "zotero"`): page +
 *   text quote, which the PDF reader re-finds on its text layer. Image and
 *   ink annotations are listed, not drawn (region locators arrive in V1.2).
 * - Deletions: an annotation deleted in Zotero goes here too; an item
 *   deleted in Zotero stays (the user may have notes on it) and is reported.
 *
 * Incremental: `since=<libraryVersion>` (Zotero has no webhooks, so it runs
 * when the user asks). One call works inside a time budget and saves where it
 * stopped; the client calls again until `done`.
 *
 * Plus "Save to Zotero": create-only, the one write that can't conflict.
 */

import "server-only";
import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { readerDb } from "@/lib/domain/reader/db";
import { connectionState, updateConnectionState } from "@/lib/domain/reader/server/integrations";
import { ReaderFetchError, readerFetch } from "@/lib/domain/reader/server/http";
import { contentTargetKey } from "@/lib/domain/reader/types";
import {
  locatorFromZoteroAnnotation,
  workFromZoteroItem,
  zoteroColor,
  zoteroItemFor,
  type ZoteroCollection,
  type ZoteroItemData,
  type ZoteroObject,
} from "../import/zotero-map";
import { identifierKeys } from "../identifiers";
import type { Work, WorkIdentifiers } from "../types";
import { createFolder } from "./import";
import { addIdentifiersTo, saveDescribedWork } from "./save";
import { ResearchError } from "./service";

const API = "https://api.zotero.org";
const PAGE = 100;
/** Work inside this, then save the cursor and let the client call again. */
const BUDGET_MS = 200_000;

export const ZOTERO_COPY_PREFIX = "zotero:attachment/";

type Stage = "collections" | "items" | "attachments" | "annotations" | "deleted";
const STAGES: Stage[] = ["collections", "items", "attachments", "annotations", "deleted"];

interface ZoteroState extends Record<string, unknown> {
  userId: number;
  account?: string | null;
  canWrite?: boolean;
  canReadFiles?: boolean;
  libraryVersion: number;
  /** Collection key → folder id. */
  collections: Record<string, string>;
  rootFolderId?: string;
  /** PDF attachment key → its parent item key (annotations hang off attachments). */
  attachments?: Record<string, string>;
  /** A sync in progress: where it stopped, and the version it's catching up to. */
  pending?: { stage: Stage; start: number; target: number } | null;
}

export interface ZoteroSyncSummary {
  done: boolean;
  folders: number;
  items: { created: number; updated: number; adopted: number; skipped: number };
  copies: number;
  annotations: { created: number; updated: number; removed: number };
  /** Items deleted in Zotero whose nodes were kept. */
  keptDeleted: number;
  rootFolderId: string | null;
}

async function zoteroState(ownerId: string): Promise<{ token: string } & ZoteroState> {
  const state = await connectionState<ZoteroState>(ownerId, "zotero");
  if (!state?.userId) throw new ResearchError("Connect Zotero first (Settings → Reader → Connections)", 400);
  return { collections: {}, libraryVersion: 0, ...state };
}

function headers(token: string): Record<string, string> {
  return { "Zotero-API-Key": token, "Zotero-API-Version": "3" };
}

async function zoteroGet<T>(token: string, url: string): Promise<{ body: T; version: number; total: number | null }> {
  const result = await readerFetch(url, { headers: headers(token), accept: "application/json", timeoutMs: 30_000, maxBytes: 20 * 1024 * 1024 });
  const total = Number(result.headers.get("total-results"));
  return {
    body: JSON.parse(result.body.toString("utf8")) as T,
    version: Number(result.headers.get("last-modified-version")) || 0,
    total: Number.isFinite(total) ? total : null,
  };
}

async function ensureRootFolder(ownerId: string, state: ZoteroState): Promise<string> {
  if (state.rootFolderId) {
    const existing = await prisma.contentNode.findFirst({ where: { id: state.rootFolderId, ownerId, deletedAt: null }, select: { id: true } });
    if (existing) return existing.id;
  }
  const id = await createFolder(ownerId, null, "Zotero");
  state.rootFolderId = id;
  return id;
}

export async function syncZotero(ownerId: string): Promise<ZoteroSyncSummary> {
  const state = await zoteroState(ownerId);
  const { token, userId } = state;
  const base = `${API}/users/${userId}`;
  const started = Date.now();
  const outOfTime = () => Date.now() - started > BUDGET_MS;
  const summary: ZoteroSyncSummary = {
    done: false,
    folders: 0,
    items: { created: 0, updated: 0, adopted: 0, skipped: 0 },
    copies: 0,
    annotations: { created: 0, updated: 0, removed: 0 },
    keptDeleted: 0,
    rootFolderId: null,
  };
  const since = state.libraryVersion ?? 0;
  const pending = state.pending ?? { stage: "collections" as Stage, start: 0, target: 0 };
  const rootFolderId = await ensureRootFolder(ownerId, state);
  summary.rootFolderId = rootFolderId;
  state.attachments ??= {};

  const save = async (patch: Partial<ZoteroState>, synced = false) =>
    updateConnectionState(ownerId, "zotero", { ...patch, rootFolderId: state.rootFolderId, collections: state.collections, attachments: state.attachments }, { synced });

  for (let stageIndex = STAGES.indexOf(pending.stage); stageIndex < STAGES.length; stageIndex++) {
    const stage = STAGES[stageIndex];
    let start = stage === pending.stage ? pending.start : 0;

    if (stage === "collections") {
      // Collections are few; read them all, then create parents before children.
      const all: Array<ZoteroObject<ZoteroCollection>> = [];
      for (;;) {
        const page = await zoteroGet<Array<ZoteroObject<ZoteroCollection>>>(token, `${base}/collections?since=${since}&limit=${PAGE}&start=${start}`);
        pending.target = Math.max(pending.target, page.version);
        all.push(...page.body);
        start += PAGE;
        if (page.body.length < PAGE) break;
      }
      const byKey = new Map(all.map((collection) => [collection.key, collection]));
      const placing = new Set<string>();
      const place = async (key: string): Promise<string> => {
        const known = state.collections[key];
        const collection = byKey.get(key);
        if (known && !collection) return known;
        const parentKey = collection?.data.parentCollection || null;
        if (placing.has(key)) return rootFolderId; // a cycle can't happen in Zotero, but never loop
        placing.add(key);
        const parentFolder = parentKey ? await place(parentKey) : rootFolderId;
        const name = collection?.data.name ?? "Collection";
        const existing = known
          ? await prisma.contentNode.findFirst({ where: { id: known, ownerId, deletedAt: null }, select: { id: true, title: true } })
          : null;
        if (existing) {
          if (existing.title !== name) await prisma.contentNode.update({ where: { id: existing.id }, data: { title: name.slice(0, 255) } });
          return existing.id;
        }
        const id = await createFolder(ownerId, parentFolder, name);
        state.collections[key] = id;
        summary.folders++;
        return id;
      };
      for (const collection of all) await place(collection.key);
      await save({ pending: { stage: "items", start: 0, target: pending.target } });
      continue;
    }

    if (stage === "items") {
      for (;;) {
        if (outOfTime()) {
          await save({ pending: { stage, start, target: pending.target } });
          return summary;
        }
        const page = await zoteroGet<Array<ZoteroObject<ZoteroItemData>>>(
          token,
          `${base}/items/top?since=${since}&limit=${PAGE}&start=${start}&include=data,csljson`
        );
        pending.target = Math.max(pending.target, page.version);
        for (const item of page.body) {
          if (["note", "attachment", "annotation"].includes(item.data.itemType)) {
            summary.items.skipped++;
            continue;
          }
          const work = workFromZoteroItem(item, userId, state.account);
          if (!work) {
            summary.items.skipped++;
            continue;
          }
          const mine = await prisma.workMeta.findFirst({ where: { ownerId, zoteroKey: item.key }, select: { contentId: true } });
          if (mine) {
            // Zotero is the truth for metadata; placement and reading state are the user's.
            await prisma.workMeta.update({
              where: { contentId: mine.contentId },
              data: {
                title: work.title.slice(0, 1000),
                authors: work.authors.map((author) => author.name).slice(0, 200),
                year: work.year,
                venue: work.venue?.slice(0, 500) ?? null,
                abstract: work.abstract,
                type: work.type,
                face: work.face as unknown as Prisma.InputJsonValue,
              },
            });
            await addIdentifiersTo(ownerId, mine.contentId, work);
            await prisma.contentNode.update({ where: { id: mine.contentId }, data: { title: work.title.slice(0, 255) } });
            summary.items.updated++;
            continue;
          }
          const folderId = state.collections[item.data.collections?.[0] ?? ""] ?? rootFolderId;
          const saved = await saveDescribedWork({ ownerId, work, folderId, sourceAdapter: "import:zotero" });
          if (!saved.contentId) {
            summary.items.skipped++;
            continue;
          }
          // Adopt: the Work already saved from search becomes this Zotero item's node.
          const claimed = await prisma.workMeta.updateMany({ where: { contentId: saved.contentId, ownerId, zoteroKey: null }, data: { zoteroKey: item.key } });
          if (saved.outcome === "created") summary.items.created++;
          else if (claimed.count) summary.items.adopted++;
          else summary.items.skipped++;
        }
        start += PAGE;
        if (page.body.length < PAGE) break;
      }
      await save({ pending: { stage: "attachments", start: 0, target: pending.target } });
      continue;
    }

    if (stage === "attachments") {
      for (;;) {
        if (outOfTime()) {
          await save({ pending: { stage, start, target: pending.target } });
          return summary;
        }
        const page = await zoteroGet<Array<ZoteroObject<ZoteroItemData>>>(token, `${base}/items?itemType=attachment&since=${since}&limit=${PAGE}&start=${start}`);
        pending.target = Math.max(pending.target, page.version);
        for (const attachment of page.body) {
          const data = attachment.data;
          if (!data.parentItem || data.contentType !== "application/pdf") continue;
          state.attachments[attachment.key] = data.parentItem;
          // Only files in Zotero storage can be streamed (linked files live on the user's disk).
          if (!state.canReadFiles || !["imported_file", "imported_url"].includes(data.linkMode ?? "")) continue;
          const updated = await prisma.workMeta.updateMany({
            where: { ownerId, zoteroKey: data.parentItem, copyPolicy: "link" },
            data: { copyPolicy: "on-demand", copyUrl: `${ZOTERO_COPY_PREFIX}${attachment.key}` },
          });
          summary.copies += updated.count;
        }
        start += PAGE;
        if (page.body.length < PAGE) break;
      }
      await save({ pending: { stage: "annotations", start: 0, target: pending.target } });
      continue;
    }

    if (stage === "annotations") {
      for (;;) {
        if (outOfTime()) {
          await save({ pending: { stage, start, target: pending.target } });
          return summary;
        }
        const page = await zoteroGet<Array<ZoteroObject<ZoteroItemData>>>(token, `${base}/items?itemType=annotation&since=${since}&limit=${PAGE}&start=${start}`);
        pending.target = Math.max(pending.target, page.version);
        for (const annotation of page.body) {
          const data = annotation.data;
          if (!data.parentItem) continue;
          let parentKey = state.attachments[data.parentItem];
          if (!parentKey) {
            // An attachment from before this sync's window: ask once.
            const attachment = await zoteroGet<ZoteroObject<ZoteroItemData>>(token, `${base}/items/${data.parentItem}`).catch(() => null);
            parentKey = attachment?.body.data.parentItem ?? "";
            if (parentKey) state.attachments[data.parentItem] = parentKey;
          }
          const work = parentKey ? await prisma.workMeta.findFirst({ where: { ownerId, zoteroKey: parentKey }, select: { contentId: true } }) : null;
          if (!work) continue;
          const kind = data.annotationType === "note" ? "note" : "highlight";
          const color = data.annotationType === "underline" ? `underline:${zoteroColor(data.annotationColor)}` : zoteroColor(data.annotationColor);
          const row = {
            targetKey: contentTargetKey(work.contentId),
            kind,
            locator: locatorFromZoteroAnnotation(data) as unknown as Prisma.InputJsonValue,
            color,
            body: data.annotationComment?.trim() || null,
          };
          const externalId = `zotero:${annotation.key}`;
          const existing = await readerDb.readerAnnotation.findFirst({ where: { ownerId, source: "zotero", externalId } });
          if (existing) {
            await readerDb.readerAnnotation.update({ where: { id: existing.id }, data: row });
            summary.annotations.updated++;
          } else {
            await readerDb.readerAnnotation.create({ data: { ownerId, source: "zotero", externalId, ...row } });
            summary.annotations.created++;
          }
        }
        start += PAGE;
        if (page.body.length < PAGE) break;
      }
      await save({ pending: { stage: "deleted", start: 0, target: pending.target } });
      continue;
    }

    // deleted
    if (since > 0) {
      const page = await zoteroGet<{ items?: string[]; collections?: string[] }>(token, `${base}/deleted?since=${since}`);
      pending.target = Math.max(pending.target, page.version);
      const keys = page.body.items ?? [];
      if (keys.length) {
        const removed = await readerDb.readerAnnotation.deleteMany({ where: { ownerId, source: "zotero", externalId: { in: keys.map((key) => `zotero:${key}`) } } });
        summary.annotations.removed = removed.count;
        summary.keptDeleted = await prisma.workMeta.count({ where: { ownerId, zoteroKey: { in: keys } } });
      }
    }
  }

  await save({ libraryVersion: Math.max(pending.target, since), pending: null }, true);
  summary.done = true;
  return summary;
}

// ── Streaming a stored PDF ───────────────────────────────────────────────

/** The bytes of a PDF kept in the user's Zotero storage (redirects to S3 drop the key). */
export async function zoteroAttachmentBytes(ownerId: string, copyUrl: string, maxBytes: number): Promise<Buffer> {
  const key = copyUrl.slice(ZOTERO_COPY_PREFIX.length);
  if (!/^[A-Z0-9]{8}$/.test(key)) throw new ResearchError("Not a Zotero attachment", 400);
  const state = await zoteroState(ownerId);
  const result = await readerFetch(`${API}/users/${state.userId}/items/${key}/file`, {
    headers: headers(state.token),
    accept: "application/pdf",
    maxBytes,
    timeoutMs: 30_000,
  });
  return result.body;
}

// ── Save to Zotero (create-only) ─────────────────────────────────────────

export async function listZoteroCollections(ownerId: string): Promise<Array<{ key: string; name: string; parent: string | null }>> {
  const state = await zoteroState(ownerId);
  const out: Array<{ key: string; name: string; parent: string | null }> = [];
  for (let start = 0; start < 5_000; start += PAGE) {
    const page = await zoteroGet<Array<ZoteroObject<ZoteroCollection>>>(state.token, `${API}/users/${state.userId}/collections?limit=${PAGE}&start=${start}`);
    out.push(...page.body.map((collection) => ({ key: collection.key, name: collection.data.name, parent: collection.data.parentCollection || null })));
    if (page.body.length < PAGE) break;
  }
  return out;
}

export async function saveToZotero(ownerId: string, contentId: string, collectionKey: string | null): Promise<{ key: string; url: string }> {
  const state = await zoteroState(ownerId);
  if (!state.canWrite) throw new ResearchError("Your Zotero key is read-only — create one with “Allow write access” and reconnect", 400);
  const meta = await prisma.workMeta.findFirst({ where: { contentId, ownerId }, include: { content: { select: { externalPayload: { select: { url: true } } } } } });
  if (!meta) throw new ResearchError("This isn't a saved research work", 404);
  if (meta.zoteroKey) throw new ResearchError("It's already in your Zotero library", 409);
  const work: Work = {
    key: meta.workKey,
    type: meta.type,
    title: meta.title,
    authors: meta.authors.map((name) => ({ name })),
    year: meta.year,
    venue: meta.venue,
    abstract: meta.abstract,
    tldr: null,
    identifiers: (meta.identifiers ?? {}) as WorkIdentifiers,
    copies: [],
    license: meta.license,
    citedByCount: null,
    referenceCount: null,
    retraction: null,
    face: (meta.face ?? {}) as Record<string, unknown>,
    provenance: meta.provenance,
    landingUrl: meta.content.externalPayload?.url ?? null,
  };
  const body = JSON.stringify([zoteroItemFor(work, collectionKey)]);
  const result = await readerFetch(`${API}/users/${state.userId}/items`, {
    method: "POST",
    body,
    headers: { ...headers(state.token), "Content-Type": "application/json", "Zotero-Write-Token": crypto.randomUUID().replace(/-/g, "") },
    accept: "application/json",
    timeoutMs: 30_000,
  });
  const answer = JSON.parse(result.body.toString("utf8")) as { successful?: Record<string, { key: string }>; failed?: Record<string, { message?: string }> };
  const created = answer.successful?.["0"];
  if (!created) throw new ReaderFetchError(`Zotero refused it: ${answer.failed?.["0"]?.message ?? "unknown reason"}`, 502);
  // Remember the pairing so the next sync updates this node instead of adding a second.
  await prisma.workMeta.update({
    where: { contentId },
    data: {
      zoteroKey: created.key,
      identifierKeys: [...new Set([...meta.identifierKeys, ...identifierKeys({ zotero: [`${state.userId}/${created.key}`] })])],
      identifiers: { ...((meta.identifiers ?? {}) as WorkIdentifiers), zotero: [`${state.userId}/${created.key}`] } as unknown as Prisma.InputJsonValue,
    },
  });
  return { key: created.key, url: state.account ? `https://www.zotero.org/${encodeURIComponent(state.account)}/items/${created.key}` : `https://www.zotero.org/users/${state.userId}/items/${created.key}` };
}
