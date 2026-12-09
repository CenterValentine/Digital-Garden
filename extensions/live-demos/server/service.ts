/**
 * Live Demo publishing: tree → preflight → immutable release in storage.
 *
 * A release is a full copy of the site at one moment. The demo host serves
 * ONLY from releases (drafts excepted), so editing a file never changes what a
 * prospect sees until the next publish, and rollback is a pointer move.
 */

import { randomUUID, createHash } from "node:crypto";
import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { collectSubtree } from "@/lib/features/trash/subtree";
import { PAYLOAD_STAMP_SELECT, contentUpdatedAt } from "@/lib/domain/content/content-updated-at";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import type { StorageProvider } from "@/lib/infrastructure/storage";
import { planDemoPaths, type DemoPathPlan, type DemoTreeNode } from "../lib/paths";
import { preflightDemo, type DemoPreflightFile, type DemoPreflightResult } from "../lib/preflight";
import { demoMimeType } from "../lib/mime";
import { effectiveDemoStatus } from "../lib/servability";
import { demoUrl } from "../lib/host";
import { forgetDemoSlug } from "./cache";
import { newDraftToken } from "../lib/token";
import { demoOriginIsSecure, demoOriginPort, getDemoOrigin } from "./config";
import { readDemoSettings, packageJsonWantsBuild, type DemoChangeSource, type DemoSettings } from "../lib/demo-settings";
import { workspaceView, type WorkspaceView } from "../lib/workspace-policy";
import { lastDemoChange } from "./change-log";
import { runningWorkspacesUsd, sandboxSpendThisMonthUsd } from "./sandbox-ledger";
import { SANDBOX_MONTHLY_CAP_USD } from "../lib/sandbox-cost";
import { toolchainPublishRefusal } from "../lib/ai-guidance";
import { dependencyPreflight } from "./deps";
import type { DemoBackendSummary, ResolvedAction } from "../lib/actions";
import type { ResolvedHook } from "../lib/outbound";
import { DEMO_ACTIONS_FILE } from "../lib/actions";
import { resolveDemoActions, summarizeDemoBackend } from "./actions";

export const DRAFT_TOKEN_TTL_MS = 2 * 60 * 60 * 1000;

export interface DemoManifestFile {
  key: string;
  contentType: string;
  size: number;
  sha256: string;
}

export interface DemoManifest {
  files: Record<string, DemoManifestFile>;
  /**
   * The gateway's actions as resolved at publish (L3): frozen with the files,
   * so rollback restores what the backend may do along with the pages.
   */
  actions?: ResolvedAction[];
  /** Inbound webhooks (L4), frozen the same way: a rollback restores which hooks answer. */
  hooks?: ResolvedHook[];
}

export interface DemoRecord {
  contentId: string;
  ownerId: string;
  title: string;
  slug: string;
  status: string;
  expiresAt: Date | null;
  siteRootId: string | null;
  currentReleaseId: string | null;
  publishedAt: Date | null;
  settings: DemoSettings;
}

/** The demo, if `userId` owns it and it isn't in the trash. */
export async function loadOwnedDemo(contentId: string, userId: string): Promise<DemoRecord | null> {
  const row = await prisma.demoPayload.findFirst({
    where: { contentId, content: { ownerId: userId, deletedAt: null } },
    select: {
      contentId: true,
      slug: true,
      status: true,
      expiresAt: true,
      siteRootId: true,
      currentReleaseId: true,
      publishedAt: true,
      settings: true,
      content: { select: { ownerId: true, title: true } },
    },
  });
  if (!row) return null;
  return {
    contentId: row.contentId,
    ownerId: row.content.ownerId,
    title: row.content.title,
    slug: row.slug,
    status: row.status,
    expiresAt: row.expiresAt,
    siteRootId: row.siteRootId,
    currentReleaseId: row.currentReleaseId,
    publishedAt: row.publishedAt,
    settings: readDemoSettings(row.settings),
  };
}

/** Where a demo's site files live: a pointed folder, or the demo itself (§4.2). */
export function resolveDemoSiteRoot(demo: { contentId: string; siteRootId: string | null }): string {
  return demo.siteRootId ?? demo.contentId;
}

export interface DemoPlanWithContent {
  plan: DemoPathPlan;
  /** Text bodies of HTML and code entries, by node id. */
  texts: Map<string, string>;
  /** File entries: storage location and size, by node id. */
  files: Map<string, { storageKey: string; storageProvider: string; size: number; mimeType: string }>;
  /** Content stamp per node (payload rows included) — the compare-and-set value AI edits pass back. */
  stamps: Map<string, Date>;
  /** Code items' languages, by node id. */
  languages: Map<string, string>;
  /** Every live node under the site root (folders and resources too), for path lookups. */
  nodes: Array<{ id: string; parentId: string | null; title: string; contentType: string }>;
}

/** Plan the site from the live tree, loading what preflight and publishing need. */
export async function planDemoSite(demo: DemoRecord): Promise<DemoPlanWithContent> {
  const rootId = resolveDemoSiteRoot(demo);
  const subtree = await collectSubtree(rootId);
  const ids = subtree.filter((row) => row.deletedAt === null && row.ownerId === demo.ownerId).map((row) => row.id);

  const nodes = await prisma.contentNode.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: {
      id: true,
      parentId: true,
      title: true,
      contentType: true,
      updatedAt: true,
      ...PAYLOAD_STAMP_SELECT,
      codePayload: { select: { language: true, code: true, updatedAt: true } },
      htmlPayload: { select: { html: true, updatedAt: true } },
      filePayload: {
        select: { fileName: true, storageKey: true, storageProvider: true, fileSize: true, mimeType: true, uploadStatus: true, updatedAt: true },
      },
    },
  });

  const treeNodes: DemoTreeNode[] = nodes.map((node) => ({
    id: node.id,
    parentId: node.parentId,
    title: node.title,
    contentType: node.contentType,
    codeLanguage: node.codePayload?.language ?? null,
    fileName: node.filePayload?.fileName ?? null,
  }));
  const plan = planDemoPaths(rootId, treeNodes);

  const texts = new Map<string, string>();
  const files = new Map<string, { storageKey: string; storageProvider: string; size: number; mimeType: string }>();
  const stamps = new Map<string, Date>();
  const languages = new Map<string, string>();
  for (const node of nodes) {
    stamps.set(node.id, contentUpdatedAt(node));
    if (node.codePayload) languages.set(node.id, node.codePayload.language);
    if (node.htmlPayload) texts.set(node.id, node.htmlPayload.html);
    else if (node.codePayload) texts.set(node.id, node.codePayload.code);
    else if (node.filePayload && node.filePayload.uploadStatus === "ready") {
      files.set(node.id, {
        storageKey: node.filePayload.storageKey,
        storageProvider: node.filePayload.storageProvider,
        size: Number(node.filePayload.fileSize),
        mimeType: node.filePayload.mimeType,
      });
    }
  }
  return {
    plan,
    texts,
    files,
    stamps,
    languages,
    nodes: nodes.map((node) => ({ id: node.id, parentId: node.parentId, title: node.title, contentType: node.contentType })),
  };
}

export function preflightFromPlan(site: DemoPlanWithContent): DemoPreflightResult {
  const preflightFiles: DemoPreflightFile[] = site.plan.entries.map((entry) => {
    const text = site.texts.get(entry.nodeId);
    if (text !== undefined) return { path: entry.path, size: Buffer.byteLength(text, "utf8"), text };
    return { path: entry.path, size: site.files.get(entry.nodeId)?.size ?? 0 };
  });
  const result = preflightDemo(site.plan, preflightFiles);
  // An upload still in flight has no bytes to publish.
  for (const entry of site.plan.entries) {
    if (entry.kind === "file" && !site.files.has(entry.nodeId)) {
      result.issues.push({
        severity: "block",
        code: "file-not-ready",
        path: entry.path,
        message: `${entry.path} hasn't finished uploading.`,
      });
      result.blocked = true;
    }
  }
  return result;
}

async function readStream(stream: ReadableStream): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export interface PublishOutcome {
  published: boolean;
  releaseId?: string;
  fileCount?: number;
  totalBytes?: number;
  preflight: DemoPreflightResult;
  url?: string;
}

/**
 * Publish the demo's current tree as a new release and make it live.
 * Blocked preflight → nothing is written, and the result says why.
 */
export async function publishDemo(
  demo: DemoRecord,
  publishedBy: "user" | "ai",
  request?: Request,
): Promise<PublishOutcome> {
  if (demo.settings.toolchain) {
    // The source tree is not the site: a toolchain demo publishes a BUILD (§14.2).
    const message = toolchainPublishRefusal({ demoId: demo.contentId, ...demo.settings });
    return { published: false, preflight: { blocked: true, issues: [{ severity: "block", code: "needs-build", message }] } };
  }
  const site = await planDemoSite(demo);
  const preflight = preflightFromPlan(site);
  const { actions, hooks } = await actionsForRelease(demo, site, preflight);
  // CDN imports follow the trusted list too (§16.7, V16).
  await dependencyPreflight(demo, site, preflight, { toolchain: false, files: siteTextFiles(site) });
  if (preflight.blocked) return { published: false, preflight };

  const releaseId = randomUUID();
  const target = await getUserStorageProvider(demo.ownerId);
  const sources = new Map<string, StorageProvider>();
  const manifest: DemoManifest = { files: {}, actions, hooks };
  let totalBytes = 0;

  for (const entry of site.plan.entries) {
    let bytes: Buffer;
    let fallbackType: string | null = null;
    const text = site.texts.get(entry.nodeId);
    if (text !== undefined) {
      bytes = Buffer.from(text, "utf8");
    } else {
      const file = site.files.get(entry.nodeId);
      if (!file) continue; // preflight blocked these; defensive only
      let source = sources.get(file.storageProvider);
      if (!source) {
        source = await getUserStorageProvider(demo.ownerId, file.storageProvider as "r2" | "s3" | "vercel");
        sources.set(file.storageProvider, source);
      }
      bytes = await readStream(await source.getFileStream(file.storageKey));
      fallbackType = file.mimeType;
    }
    const key = releaseFileKey(demo.contentId, releaseId, entry.path);
    const contentType = demoMimeType(entry.path, fallbackType);
    await target.uploadFile(key, bytes, contentType);
    manifest.files[entry.path] = {
      key,
      contentType,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    totalBytes += bytes.length;
  }

  await commitRelease(demo, releaseId, manifest, publishedBy, preflight);
  return { published: true, releaseId, fileCount: Object.keys(manifest.files).length, totalBytes, preflight, url: liveDemoUrl(demo.slug, request) };
}

/**
 * Resolve the demo's actions for a release. A broken actions file BLOCKS the
 * publish (the AI or user fixes it) rather than shipping a site whose calls
 * would all fail.
 */
async function actionsForRelease(demo: DemoRecord, site: DemoPlanWithContent, preflight: DemoPreflightResult): Promise<{ actions: ResolvedAction[]; hooks: ResolvedHook[] }> {
  const state = await resolveDemoActions(demo, site);
  for (const message of state.errors) {
    preflight.issues.push({ severity: "block", code: "actions", path: DEMO_ACTIONS_FILE, message });
    preflight.blocked = true;
  }
  return { actions: state.actions, hooks: state.hooks };
}

/** The site's text files, for the CDN-import check. */
function siteTextFiles(site: DemoPlanWithContent): Array<{ path: string; text?: string }> {
  return site.plan.entries.map((entry) => ({ path: entry.path, text: site.texts.get(entry.nodeId) }));
}

/** Merge `patch` into the stored settings JSON (the other writers spread it the same way). */
export async function patchDemoSettings(demo: DemoRecord, patch: Record<string, unknown>): Promise<void> {
  const row = await prisma.demoPayload.findUnique({ where: { contentId: demo.contentId }, select: { settings: true } });
  const stored = row?.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? (row.settings as Record<string, unknown>) : {};
  const next = { ...stored, ...patch };
  await prisma.demoPayload.update({ where: { contentId: demo.contentId }, data: { settings: next as unknown as Prisma.InputJsonValue } });
  demo.settings = readDemoSettings(next);
  forgetDemoSlug(demo.slug);
}

/** Write the release row and make it live — the one commit every publish path ends in. */
async function commitRelease(
  demo: DemoRecord,
  releaseId: string,
  manifest: DemoManifest,
  publishedBy: "user" | "ai",
  preflight: DemoPreflightResult,
): Promise<void> {
  const fileCount = Object.keys(manifest.files).length;
  const totalBytes = Object.values(manifest.files).reduce((sum, file) => sum + file.size, 0);
  const now = new Date();
  await prisma.$transaction([
    prisma.demoRelease.create({
      data: {
        id: releaseId,
        demoId: demo.contentId,
        manifest: manifest as unknown as Prisma.InputJsonValue,
        fileCount,
        totalBytes,
        publishedBy,
        preflight: { issues: preflight.issues } as unknown as Prisma.InputJsonValue,
        publishedAt: now,
      },
    }),
    prisma.demoPayload.update({
      where: { contentId: demo.contentId },
      data: { status: "live", currentReleaseId: releaseId, publishedAt: now },
    }),
  ]);
  forgetDemoSlug(demo.slug);
}

/** Where a release's file lives in storage. */
export function releaseFileKey(demoId: string, releaseId: string, path: string): string {
  return `live-demos/${demoId}/${releaseId}/${path}`;
}

export interface BuildFile {
  path: string;
  size: number;
  sha256: string;
  /** Text content (for the secret scan), when the file is text. */
  text?: string;
}

/**
 * Preflight for a BUILD (helper upload or cloud workspace): the same rules as
 * a garden publish — index.html, size, secrets — over a plain path list.
 */
export function preflightBuild(files: BuildFile[]): DemoPreflightResult {
  const plan: DemoPathPlan = {
    entries: files.map((file) => ({ path: file.path, nodeId: file.path, kind: "file" as const })),
    skipped: [],
    invalid: [],
    collisions: [],
  };
  return preflightDemo(plan as DemoPathPlan, files.map((file) => ({ path: file.path, size: file.size, text: file.text })));
}

/**
 * Publish a build whose files are ALREADY in storage at `releaseFileKey(...)`
 * (the helper PUTs them there; the workspace uploads them). Preflight first;
 * a blocked build writes no release (the orphaned objects cost cents).
 */
export async function commitBuildRelease(
  demo: DemoRecord,
  releaseId: string,
  files: BuildFile[],
  publishedBy: "user" | "ai",
  request?: Request,
): Promise<PublishOutcome> {
  const preflight = preflightBuild(files);
  // The actions file, package.json and the lockfile live with the SOURCE (they never ship in a build).
  const source = await planDemoSite(demo);
  const { actions, hooks } = await actionsForRelease(demo, source, preflight);
  // The publish check that holds on every path (§16.2): trusted direct
  // dependencies, a lockfile, no locked version younger than the release age,
  // and the build's CDN imports.
  await dependencyPreflight(demo, source, preflight, { toolchain: true, files });
  if (preflight.blocked) return { published: false, preflight };
  const manifest: DemoManifest = { files: {}, actions, hooks };
  for (const file of files) {
    manifest.files[file.path] = {
      key: releaseFileKey(demo.contentId, releaseId, file.path),
      contentType: demoMimeType(file.path, null),
      size: file.size,
      sha256: file.sha256,
    };
  }
  await commitRelease(demo, releaseId, manifest, publishedBy, preflight);
  return {
    published: true,
    releaseId,
    fileCount: files.length,
    totalBytes: files.reduce((sum, file) => sum + file.size, 0),
    preflight,
    url: liveDemoUrl(demo.slug, request),
  };
}

/**
 * Switch toolchain mode. The demo's ContentNode is touched too, so the Finder
 * feed re-sends it with `keepDownloaded` (a build needs every source file on
 * the Mac, not placeholders).
 */
export async function setDemoToolchain(demo: DemoRecord, on: boolean): Promise<void> {
  const row = await prisma.demoPayload.findUnique({ where: { contentId: demo.contentId }, select: { settings: true } });
  const stored = row?.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? (row.settings as Record<string, unknown>) : {};
  await prisma.$transaction([
    prisma.demoPayload.update({
      where: { contentId: demo.contentId },
      data: { settings: { ...stored, toolchain: on } as unknown as Prisma.InputJsonValue },
    }),
    prisma.contentNode.update({ where: { id: demo.contentId }, data: { updatedAt: new Date() } }),
  ]);
  demo.settings = { ...demo.settings, toolchain: on };
}

/** Does the demo's site have a top-level package.json with a build script? */
export async function demoWantsToolchain(demo: DemoRecord): Promise<boolean> {
  const rootId = resolveDemoSiteRoot(demo);
  const node = await prisma.contentNode.findFirst({
    where: { parentId: rootId, title: "package.json", deletedAt: null },
    select: { codePayload: { select: { code: true } } },
  });
  return packageJsonWantsBuild(node?.codePayload?.code);
}

/** Take the demo off the public address. Releases are kept for republish/rollback. */
export async function unpublishDemo(demo: DemoRecord): Promise<void> {
  await prisma.demoPayload.update({ where: { contentId: demo.contentId }, data: { status: "draft" } });
  forgetDemoSlug(demo.slug);
}

export async function setDemoPaused(demo: DemoRecord, paused: boolean): Promise<void> {
  const status = paused ? "paused" : demo.currentReleaseId ? "live" : "draft";
  await prisma.demoPayload.update({ where: { contentId: demo.contentId }, data: { status } });
  forgetDemoSlug(demo.slug);
}

export async function setDemoExpiry(demo: DemoRecord, expiresAt: Date | null): Promise<void> {
  await prisma.demoPayload.update({ where: { contentId: demo.contentId }, data: { expiresAt } });
  forgetDemoSlug(demo.slug);
}

/** Point the live address at an earlier release of the same demo. */
export async function rollbackDemo(demo: DemoRecord, releaseId: string): Promise<boolean> {
  const release = await prisma.demoRelease.findFirst({
    where: { id: releaseId, demoId: demo.contentId },
    select: { id: true },
  });
  if (!release) return false;
  await prisma.demoPayload.update({
    where: { contentId: demo.contentId },
    data: { currentReleaseId: release.id, status: demo.status === "paused" ? "paused" : "live" },
  });
  forgetDemoSlug(demo.slug);
  return true;
}

/** Mint a draft-preview address for the demo's owner (D4, §4.5). */
export async function mintDraftPreview(demo: DemoRecord, userId: string, request?: Request): Promise<{ url: string; expiresAt: Date }> {
  const token = newDraftToken();
  const expiresAt = new Date(Date.now() + DRAFT_TOKEN_TTL_MS);
  await prisma.demoPreviewToken.create({ data: { token, demoId: demo.contentId, userId, expiresAt } });
  return { url: liveDemoUrl(`draft-${token}`, request), expiresAt };
}

export function liveDemoUrl(label: string, request?: Request): string {
  const origin = getDemoOrigin();
  if (!origin) return "";
  const secure = demoOriginIsSecure(origin);
  return `${demoUrl(label, origin, secure)}${demoOriginPort(request)}`;
}

export interface DemoSummary {
  contentId: string;
  title: string;
  slug: string;
  status: string;
  effectiveStatus: string;
  expiresAt: string | null;
  publishedAt: string | null;
  siteRootId: string | null;
  siteRootTitle: string | null;
  currentReleaseId: string | null;
  url: string;
  originConfigured: boolean;
  releases: Array<{ id: string; publishedAt: string; publishedBy: string; fileCount: number; totalBytes: number }>;
  views: { total: number; visitors: number; last: string | null; last7Days: number };
  /** Toolchain mode (L2c): the demo is built before it's published. */
  toolchain: boolean;
  /** A top-level package.json with a build script exists but toolchain mode is off. */
  toolchainSuggested: boolean;
  /** Where the latest edit came from (Finder, AI, the garden editor, the cloud workspace). */
  lastChange: { source: DemoChangeSource; at: string; path: string | null } | null;
  /** The cloud workspace (L2d): running, paused (snapshot kept) or never started. */
  workspace: WorkspaceView;
  /** This month's sandbox spend (every demo, every purpose) against the wall — toolchain demos only. */
  sandboxSpend: { spentUsd: number; capUsd: number } | null;
  /** The gateway (L3): actions from garden.actions.json, the demo's databases, activity. */
  backend: DemoBackendSummary;
}

export async function summarizeDemo(demo: DemoRecord, request?: Request): Promise<DemoSummary> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [releases, total, last7Days, last, visitors, siteRoot, wantsToolchain, lastChange, spentUsd] = await Promise.all([
    prisma.demoRelease.findMany({
      where: { demoId: demo.contentId },
      orderBy: { publishedAt: "desc" },
      take: 20,
      select: { id: true, publishedAt: true, publishedBy: true, fileCount: true, totalBytes: true },
    }),
    prisma.demoEvent.count({ where: { demoId: demo.contentId, kind: "view", draft: false } }),
    prisma.demoEvent.count({ where: { demoId: demo.contentId, kind: "view", draft: false, at: { gte: weekAgo } } }),
    prisma.demoEvent.findFirst({
      where: { demoId: demo.contentId, kind: "view", draft: false },
      orderBy: { at: "desc" },
      select: { at: true },
    }),
    prisma.demoEvent.groupBy({
      by: ["visitorId"],
      where: { demoId: demo.contentId, kind: "view", draft: false, visitorId: { not: null } },
    }),
    demo.siteRootId
      ? prisma.contentNode.findUnique({ where: { id: demo.siteRootId }, select: { title: true, deletedAt: true } })
      : Promise.resolve(null),
    demo.settings.toolchain ? Promise.resolve(false) : demoWantsToolchain(demo),
    lastDemoChange(demo.contentId),
    demo.settings.toolchain
      ? Promise.all([sandboxSpendThisMonthUsd(), runningWorkspacesUsd()]).then(([done, running]) => done + running).catch(() => null)
      : Promise.resolve(null),
  ]);
  return {
    contentId: demo.contentId,
    title: demo.title,
    slug: demo.slug,
    status: demo.status,
    effectiveStatus: effectiveDemoStatus(demo, new Date()),
    expiresAt: demo.expiresAt?.toISOString() ?? null,
    publishedAt: demo.publishedAt?.toISOString() ?? null,
    siteRootId: demo.siteRootId,
    siteRootTitle: siteRoot && !siteRoot.deletedAt ? siteRoot.title : null,
    currentReleaseId: demo.currentReleaseId,
    url: liveDemoUrl(demo.slug, request),
    originConfigured: Boolean(getDemoOrigin()),
    releases: releases.map((release) => ({
      id: release.id,
      publishedAt: release.publishedAt.toISOString(),
      publishedBy: release.publishedBy,
      fileCount: release.fileCount,
      totalBytes: release.totalBytes,
    })),
    views: {
      total,
      visitors: visitors.length,
      last: last?.at.toISOString() ?? null,
      last7Days,
    },
    toolchain: demo.settings.toolchain,
    toolchainSuggested: wantsToolchain,
    lastChange: lastChange ? { source: lastChange.source, at: lastChange.at, path: lastChange.path ?? null } : null,
    workspace: workspaceView(demo.settings.workspace),
    sandboxSpend: spentUsd === null ? null : { spentUsd, capUsd: SANDBOX_MONTHLY_CAP_USD },
    backend: await summarizeDemoBackend(demo, await planDemoSite(demo)),
  };
}
