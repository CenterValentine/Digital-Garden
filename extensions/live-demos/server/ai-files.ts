import "server-only";

/**
 * Live Demo operations for AI tools (plan §14.3): list, read, search, edit,
 * write, delete, create, publish — by PATH. The MCP tools wrap these
 * (lib/domain/mcp/tools/demos.ts); DG's own chat can wrap the same functions.
 *
 * Paths resolve exactly as publishing resolves them (planDemoSite →
 * planDemoPaths), so "the file the AI edited" and "the file the address
 * serves" are always the same item. Writes are compare-and-set on the content
 * stamp, like garden_write_code. Nothing here checks token scope: callers do.
 */

import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { extractSearchTextFromCode, extractSearchTextFromHtml } from "@/lib/domain/content/search-text";
import { trashContent } from "@/lib/domain/content/trash-content";
import { PAYLOAD_STAMP_SELECT, contentUpdatedAt } from "@/lib/domain/content/content-updated-at";
import {
  MAX_DEMO_TEXT_BYTES,
  applyDemoEdits,
  languageForName,
  parseDemoPath,
  searchDemoFiles,
  textKindForName,
  type DemoEdit,
  type DemoSearchResult,
} from "../lib/site-files";
import { buildDemoSlug, randomDemoSuffix } from "../lib/slug";
import { checkDemoSite, type SiteCheckIssue } from "../lib/site-check";
import { effectiveDemoStatus } from "../lib/servability";
import { buildDemoPayloadCreate, isDemoSlugTaken } from "./create";
import {
  liveDemoUrl,
  loadOwnedDemo,
  planDemoSite,
  publishDemo,
  resolveDemoSiteRoot,
  setDemoExpiry,
  unpublishDemo,
  type DemoPlanWithContent,
  type DemoRecord,
  type PublishOutcome,
} from "./service";

export interface DemoSiteFile {
  path: string;
  kind: "html" | "code" | "file";
  bytes: number;
  updatedAt: string;
  language?: string;
  mimeType?: string;
}

export interface DemoSiteListing {
  demo: { id: string; title: string; slug: string; status: string; url: string; expiresAt: string | null };
  files: DemoSiteFile[];
  /** Items under the demo that aren't published (notes, databases, workflows…). */
  notPublished: Array<{ title: string; reason: string }>;
  /** Names that can't be URLs, and paths two items share (they block publishing). */
  problems: string[];
}

function siteFiles(site: DemoPlanWithContent): DemoSiteFile[] {
  return site.plan.entries.map((entry) => {
    const text = site.texts.get(entry.nodeId);
    const file = site.files.get(entry.nodeId);
    return {
      path: entry.path,
      kind: entry.kind,
      bytes: text !== undefined ? Buffer.byteLength(text, "utf8") : file?.size ?? 0,
      updatedAt: (site.stamps.get(entry.nodeId) ?? new Date(0)).toISOString(),
      ...(entry.kind === "code" ? { language: site.languages.get(entry.nodeId) } : {}),
      ...(file ? { mimeType: file.mimeType } : {}),
    };
  });
}

export async function listDemoSite(demo: DemoRecord): Promise<DemoSiteListing> {
  const site = await planDemoSite(demo);
  return {
    demo: {
      id: demo.contentId,
      title: demo.title,
      slug: demo.slug,
      status: effectiveDemoStatus(demo, new Date()),
      url: liveDemoUrl(demo.slug),
      expiresAt: demo.expiresAt?.toISOString() ?? null,
    },
    files: siteFiles(site),
    notPublished: site.plan.skipped.map((item) => ({ title: item.title, reason: item.reason })),
    problems: [
      ...site.plan.invalid.map((item) => `"${item.title}": ${item.reason}`),
      ...site.plan.collisions.map((c) => `${c.nodeIds.length} items would publish as "${c.path}"`),
    ],
  };
}

export interface DemoFileRead {
  error?: string;
  path?: string;
  kind?: "html" | "code" | "file";
  text?: string;
  updatedAt?: string;
  bytes?: number;
  mimeType?: string;
}

export async function readDemoFile(demo: DemoRecord, rawPath: string): Promise<DemoFileRead> {
  const parsed = parseDemoPath(rawPath);
  if (parsed.error || !parsed.path) return { error: parsed.error ?? "Invalid path." };
  const site = await planDemoSite(demo);
  const entry = site.plan.entries.find((e) => e.path === parsed.path);
  if (!entry) return { error: `No file at "${parsed.path}". garden_demo_files lists the site's files.` };
  const stamp = (site.stamps.get(entry.nodeId) ?? new Date(0)).toISOString();
  const text = site.texts.get(entry.nodeId);
  if (text !== undefined) return { path: entry.path, kind: entry.kind, text, updatedAt: stamp, bytes: Buffer.byteLength(text, "utf8") };
  const file = site.files.get(entry.nodeId);
  return { path: entry.path, kind: "file", updatedAt: stamp, bytes: file?.size ?? 0, mimeType: file?.mimeType };
}

export async function searchDemoSite(
  demo: DemoRecord,
  query: string,
  options: { regex?: boolean; caseSensitive?: boolean },
): Promise<DemoSearchResult> {
  const site = await planDemoSite(demo);
  const files = site.plan.entries.flatMap((entry) => {
    const text = site.texts.get(entry.nodeId);
    return text === undefined ? [] : [{ path: entry.path, text }];
  });
  return searchDemoFiles(files, query, options);
}

/**
 * Store one text file as an editable item: HTML names become pages, the rest
 * code items with a language from the extension. Shared by the AI tools and
 * Finder sync (D17), so both store a demo's text files the same way.
 */
export async function createDemoTextNode(input: {
  ownerId: string;
  parentId: string;
  name: string;
  text: string;
  displayOrder?: number;
}): Promise<{ id: string; kind: "html" | "code" }> {
  const kind = textKindForName(input.name);
  const language = languageForName(input.name);
  const slug = await generateUniqueSlug(input.name, input.ownerId);
  const created = await prisma.contentNode.create({
    data: {
      ownerId: input.ownerId,
      title: input.name,
      slug,
      contentType: kind,
      parentId: input.parentId,
      ...(input.displayOrder !== undefined ? { displayOrder: input.displayOrder } : {}),
      ...(kind === "html"
        ? { htmlPayload: { create: { html: input.text, searchText: extractSearchTextFromHtml(input.text), renderMode: "static" } } }
        : {
            codePayload: {
              create: {
                code: input.text,
                language,
                searchText: extractSearchTextFromCode(input.text, language),
                metadata: {} as Prisma.InputJsonValue,
              },
            },
          }),
    },
    select: { id: true },
  });
  return { id: created.id, kind };
}

export interface DemoWriteResult {
  path: string;
  action: "created" | "updated" | "refused";
  reason?: string;
  updatedAt?: string;
}

async function stampOf(id: string): Promise<string> {
  const node = await prisma.contentNode.findUnique({ where: { id }, select: { updatedAt: true, ...PAYLOAD_STAMP_SELECT } });
  return node ? contentUpdatedAt(node).toISOString() : new Date().toISOString();
}

/** Find or create the folders for `segments` under `rootId`; refuses when a non-folder holds a name. */
async function ensureFolders(
  userId: string,
  rootId: string,
  segments: string[],
  nodes: DemoPlanWithContent["nodes"],
): Promise<{ id?: string; error?: string }> {
  let parentId = rootId;
  for (const segment of segments) {
    const existing = nodes.find((node) => node.parentId === parentId && node.title === segment);
    if (existing) {
      if (existing.contentType !== "folder") return { error: `"${segment}" is a ${existing.contentType}, not a folder.` };
      parentId = existing.id;
      continue;
    }
    const slug = await generateUniqueSlug(segment, userId);
    const created = await prisma.contentNode.create({
      data: {
        ownerId: userId,
        title: segment,
        slug,
        contentType: "folder",
        parentId,
        folderPayload: { create: { viewMode: "list", viewPrefs: {} as Prisma.InputJsonValue } },
      },
      select: { id: true },
    });
    nodes.push({ id: created.id, parentId, title: segment, contentType: "folder" });
    parentId = created.id;
  }
  return { id: parentId };
}

/**
 * Create or replace text files by path. Replacing needs the `updatedAt` the
 * caller last read (refused when the file changed since). New files take
 * their name as title, so they publish at exactly the path written.
 */
export async function writeDemoFiles(
  demo: DemoRecord,
  files: Array<{ path: string; content: string; expectUpdatedAt?: string }>,
): Promise<DemoWriteResult[]> {
  const site = await planDemoSite(demo);
  const rootId = resolveDemoSiteRoot(demo);
  const results: DemoWriteResult[] = [];
  for (const file of files) {
    const parsed = parseDemoPath(file.path);
    if (parsed.error || !parsed.segments || !parsed.path) {
      results.push({ path: file.path, action: "refused", reason: parsed.error });
      continue;
    }
    if (Buffer.byteLength(file.content, "utf8") > MAX_DEMO_TEXT_BYTES) {
      results.push({ path: parsed.path, action: "refused", reason: "Larger than 1 MB; upload it with garden_upload_file instead." });
      continue;
    }
    const entry = site.plan.entries.find((e) => e.path === parsed.path);
    if (entry) {
      if (entry.kind === "file") {
        results.push({ path: parsed.path, action: "refused", reason: "That path is an uploaded file; replace it with garden_upload_file (overwriteContentId)." });
        continue;
      }
      const current = (site.stamps.get(entry.nodeId) ?? new Date(0)).toISOString();
      if (!file.expectUpdatedAt) {
        results.push({ path: parsed.path, action: "refused", reason: `The file exists. Pass expectUpdatedAt (currently ${current}) to replace it, or use garden_demo_edit.` });
        continue;
      }
      if (new Date(file.expectUpdatedAt).getTime() !== new Date(current).getTime()) {
        results.push({ path: parsed.path, action: "refused", reason: `The file changed since you read it (now ${current}). Read it again first.` });
        continue;
      }
      if (entry.kind === "html") {
        await prisma.htmlPayload.update({
          where: { contentId: entry.nodeId },
          data: { html: file.content, searchText: extractSearchTextFromHtml(file.content) },
        });
      } else {
        const language = site.languages.get(entry.nodeId) ?? languageForName(parsed.path);
        await prisma.codePayload.update({
          where: { contentId: entry.nodeId },
          data: { code: file.content, searchText: extractSearchTextFromCode(file.content, language) },
        });
      }
      site.texts.set(entry.nodeId, file.content);
      const stamp = await stampOf(entry.nodeId);
      site.stamps.set(entry.nodeId, new Date(stamp));
      results.push({ path: parsed.path, action: "updated", updatedAt: stamp });
      continue;
    }

    const name = parsed.segments[parsed.segments.length - 1];
    const folder = await ensureFolders(demo.ownerId, rootId, parsed.segments.slice(0, -1), site.nodes);
    if (folder.error || !folder.id) {
      results.push({ path: parsed.path, action: "refused", reason: folder.error });
      continue;
    }
    const clash = site.nodes.find((node) => node.parentId === folder.id && node.title === name);
    if (clash) {
      results.push({ path: parsed.path, action: "refused", reason: `A ${clash.contentType} named "${name}" is already there and isn't a published file.` });
      continue;
    }
    const kind = textKindForName(name);
    const created = await createDemoTextNode({ ownerId: demo.ownerId, parentId: folder.id, name, text: file.content });
    site.nodes.push({ id: created.id, parentId: folder.id, title: name, contentType: kind });
    results.push({ path: parsed.path, action: "created", updatedAt: await stampOf(created.id) });
  }
  return results;
}

/** Exact-text patches to one text file, all or nothing, compare-and-set on the stamp. */
export async function editDemoFile(
  demo: DemoRecord,
  rawPath: string,
  edits: DemoEdit[],
  expectUpdatedAt: string,
): Promise<{ error?: string; updatedAt?: string; path?: string }> {
  const read = await readDemoFile(demo, rawPath);
  if (read.error || !read.path) return { error: read.error };
  if (read.text === undefined) return { error: "That path is an uploaded file, not text; replace it with garden_upload_file." };
  if (new Date(expectUpdatedAt).getTime() !== new Date(read.updatedAt ?? 0).getTime()) {
    return { error: `The file changed since you read it (now ${read.updatedAt}). Read it again, then edit.` };
  }
  const applied = applyDemoEdits(read.text, edits);
  if (applied.error || applied.text === undefined) {
    return { error: `Edit ${applied.error?.index ?? 0} not applied: ${applied.error?.reason ?? "unknown"} Nothing was changed.` };
  }
  const [result] = await writeDemoFiles(demo, [{ path: read.path, content: applied.text, expectUpdatedAt: read.updatedAt }]);
  return result.action === "updated" ? { path: read.path, updatedAt: result.updatedAt } : { error: result.reason };
}

/** Move files (or folders) under the demo to the trash; the garden's trash restores them. */
export async function deleteDemoPaths(demo: DemoRecord, paths: string[]): Promise<DemoWriteResult[]> {
  const site = await planDemoSite(demo);
  const rootId = resolveDemoSiteRoot(demo);
  const results: DemoWriteResult[] = [];
  for (const raw of paths) {
    const parsed = parseDemoPath(raw);
    if (parsed.error || !parsed.segments || !parsed.path) {
      results.push({ path: raw, action: "refused", reason: parsed.error });
      continue;
    }
    // A published file first (its title may lack the extension it publishes
    // with: "index" → index.html); otherwise walk folder names (a directory).
    const entry = site.plan.entries.find((e) => e.path === parsed.path);
    let target = entry ? site.nodes.find((node) => node.id === entry.nodeId) : undefined;
    if (!target) {
      let parentId = rootId;
      for (const segment of parsed.segments) {
        target = site.nodes.find((node) => node.parentId === parentId && node.title === segment);
        if (!target) break;
        parentId = target.id;
      }
    }
    if (!target) {
      results.push({ path: parsed.path, action: "refused", reason: "Nothing at that path." });
      continue;
    }
    const outcome = await trashContent({ userId: demo.ownerId, id: target.id });
    results.push(
      outcome.error
        ? { path: parsed.path, action: "refused", reason: outcome.error.message }
        : { path: parsed.path, action: "updated", reason: "moved to the trash" },
    );
  }
  return results;
}

const STARTER_HTML = (title: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title.replace(/[<>&]/g, "")}</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <main>
    <h1>${title.replace(/[<>&]/g, "")}</h1>
  </main>
</body>
</html>
`;

const STARTER_CSS = `:root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
body { margin: 0; min-height: 100vh; }
main { max-width: 64rem; margin: 0 auto; padding: 2rem 1.25rem; }
`;

/** A new draft demo (same rules as the dialog: address, expiry, never inside a demo). */
export async function createDemoForAi(input: {
  userId: string;
  parentId: string;
  title: string;
  slugPrefix?: string;
  expiresInDays?: number | null;
  starter?: boolean;
}): Promise<{ error?: string; demo?: DemoRecord }> {
  const title = input.title.trim();
  if (!title) return { error: "A title is required." };
  let slug = "";
  for (let attempt = 0; attempt < 6 && !slug; attempt += 1) {
    const candidate = buildDemoSlug(input.slugPrefix || title, randomDemoSuffix());
    if (!(await isDemoSlugTaken(candidate))) slug = candidate;
  }
  if (!slug) return { error: "Couldn't find a free address; try a different name." };
  const days = input.expiresInDays === undefined ? 14 : input.expiresInDays;
  const expiresAt = days === null ? null : new Date(Date.now() + Math.max(1, Math.min(365, days)) * 86_400_000).toISOString();
  const payload = await buildDemoPayloadCreate(input.userId, { slug, expiresAt, source: { kind: "ai" } }, input.parentId);
  if (payload.error || !payload.payload) return { error: payload.error?.message ?? "Couldn't create the demo." };
  const node = await prisma.contentNode.create({
    data: {
      ownerId: input.userId,
      title,
      slug: await generateUniqueSlug(title, input.userId),
      contentType: "demo",
      parentId: input.parentId,
      ...payload.payload,
    },
    select: { id: true },
  });
  const demo = await loadOwnedDemo(node.id, input.userId);
  if (!demo) return { error: "The demo was created but couldn't be read back." };
  if (input.starter !== false) {
    await writeDemoFiles(demo, [
      { path: "index.html", content: STARTER_HTML(title) },
      { path: "styles.css", content: STARTER_CSS },
    ]);
  }
  return { demo };
}

export interface DemoPublishActionResult {
  error?: string;
  outcome?: PublishOutcome;
  status?: string;
  url?: string;
  expiresAt?: string | null;
}

/** publish / unpublish / extend / status, for AI callers (publishedBy "ai", D3). */
export async function demoPublishAction(
  demo: DemoRecord,
  action: "publish" | "unpublish" | "extend" | "status",
  days?: number,
): Promise<DemoPublishActionResult> {
  if (action === "publish") {
    const outcome = await publishDemo(demo, "ai");
    return { outcome, url: outcome.url };
  }
  if (action === "unpublish") {
    await unpublishDemo(demo);
    return { status: "draft", url: liveDemoUrl(demo.slug) };
  }
  if (action === "extend") {
    const add = Math.max(1, Math.min(90, Math.floor(days ?? 7)));
    const base = Math.max(Date.now(), demo.expiresAt?.getTime() ?? Date.now());
    const expiresAt = new Date(base + add * 86_400_000);
    await setDemoExpiry(demo, expiresAt);
    return { status: effectiveDemoStatus({ status: demo.status, expiresAt }, new Date()), expiresAt: expiresAt.toISOString(), url: liveDemoUrl(demo.slug) };
  }
  return { status: effectiveDemoStatus(demo, new Date()), expiresAt: demo.expiresAt?.toISOString() ?? null, url: liveDemoUrl(demo.slug) };
}

/** The browser-free check over the demo's current (draft) files. */
export async function checkDemoFiles(demo: DemoRecord): Promise<{ files: number; issues: SiteCheckIssue[] }> {
  const site = await planDemoSite(demo);
  const files = site.plan.entries.map((entry) => ({ path: entry.path, text: site.texts.get(entry.nodeId) }));
  return { files: files.length, issues: checkDemoSite(files) };
}
