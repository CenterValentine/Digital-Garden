/**
 * The demo host: answers every request on `*.<LIVE_DEMOS_ORIGIN>`.
 *
 * `proxy.ts` rewrites those requests into `app/demo-host/[[...path]]`, which
 * calls `serveDemoRequest`. It re-classifies the Host header itself, so the
 * route can never serve demo files on DG's own origin even if the proxy
 * branch were bypassed.
 *
 * Public responses never use the shared CDN cache (`private`): status,
 * pause and expiry are checked on every request, and a CDN copy would keep
 * serving a demo after it ended.
 *
 * A toolchain demo's DRAFT (§14.5) is its cloud workspace's dev server while
 * one runs (proxied with the session's gate secret, added here, server-side),
 * otherwise its latest build with a "paused" bar. Opening a draft never starts
 * a machine: that costs money, so only an explicit action does.
 */

import { createHmac, randomBytes } from "node:crypto";
import { prisma } from "@/lib/database/client";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import { classifyDemoHost, resolveSitePath, siteFilePathFromRequest } from "../lib/host";
import { demoMimeType, isHtmlPath } from "../lib/mime";
import { demoServability, draftTokenUsable, type DemoUnservableReason } from "../lib/servability";
import { readDemoSlug, rememberDemoSlug, type CachedDemo } from "./cache";
import { areDemosDisabled, getDemoOrigin } from "./config";
import { planDemoSite, type DemoRecord } from "./service";
import { readDemoSettings } from "../lib/demo-settings";
import { keepAliveFromDraft } from "./workspace";

const VISITOR_COOKIE = "dg_v";

/**
 * Inline scripts, eval and any CDN: AI-written mocks lean on all three, and
 * the origin holds nothing to protect. `frame-ancestors *` lets DG's viewer
 * iframe the demo.
 */
const DEMO_CSP =
  "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; frame-ancestors *";

function baseHeaders(draft: boolean): Headers {
  const headers = new Headers();
  headers.set("Content-Security-Policy", DEMO_CSP);
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("X-Content-Type-Options", "nosniff");
  // A draft's hostname IS its credential: never send it to third-party CDNs.
  headers.set("Referrer-Policy", draft ? "no-referrer" : "strict-origin-when-cross-origin");
  return headers;
}

const ENDED_COPY: Record<DemoUnservableReason | "not-found", { status: number; title: string; body: string }> = {
  expired: { status: 410, title: "This preview has ended", body: "The demo you're looking for was available for a limited time. Ask the person who sent it for a fresh link." },
  paused: { status: 503, title: "This preview is paused", body: "The demo is temporarily unavailable. Please check back soon." },
  unpublished: { status: 404, title: "This preview isn't available", body: "There's nothing published at this address." },
  disabled: { status: 503, title: "Previews are offline", body: "Demos are temporarily unavailable. Please check back soon." },
  "not-found": { status: 404, title: "Nothing here", body: "There's nothing published at this address." },
};

function endedPage(reason: DemoUnservableReason | "not-found", draft = false): Response {
  const copy = ENDED_COPY[reason];
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${copy.title}</title><style>
:root{color-scheme:light dark;--bg:#f7f6f3;--fg:#1f1d1a;--muted:#6b665e}
@media (prefers-color-scheme:dark){:root{--bg:#151412;--fg:#ece9e4;--muted:#9a948a}}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,-apple-system,sans-serif}
main{max-width:28rem;padding:2rem 1.25rem;text-align:center}h1{font-size:1.375rem;margin:0 0 .5rem}p{margin:0;color:var(--muted)}
</style></head><body><main><h1>${copy.title}</h1><p>${copy.body}</p></main></body></html>`;
  const headers = baseHeaders(draft);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(html, { status: copy.status, headers });
}

async function loadLiveDemo(slug: string): Promise<CachedDemo | null> {
  const cached = readDemoSlug(slug);
  if (cached !== undefined) return cached;
  const row = await prisma.demoPayload.findFirst({
    where: { slug, content: { deletedAt: null } },
    select: {
      contentId: true,
      status: true,
      expiresAt: true,
      currentReleaseId: true,
      content: { select: { ownerId: true } },
    },
  });
  let value: CachedDemo | null = null;
  if (row) {
    const release = row.currentReleaseId
      ? await prisma.demoRelease.findUnique({ where: { id: row.currentReleaseId }, select: { manifest: true } })
      : null;
    const manifest = (release?.manifest as { files?: CachedDemo["manifest"] } | null)?.files ?? null;
    value = {
      contentId: row.contentId,
      ownerId: row.content.ownerId,
      status: row.status,
      expiresAt: row.expiresAt,
      currentReleaseId: row.currentReleaseId,
      manifest,
    };
  }
  rememberDemoSlug(slug, value);
  return value;
}

function hashIp(ip: string | null): string | null {
  if (!ip) return null;
  const secret = process.env.STORAGE_ENCRYPTION_KEY ?? "live-demos";
  return createHmac("sha256", `demo-ip:${secret}`).update(ip).digest("hex").slice(0, 32);
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=") || null;
  }
  return null;
}

function logView(demoId: string, path: string, request: Request, visitorId: string, draft: boolean): void {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  prisma.demoEvent
    .create({
      data: {
        demoId,
        kind: "view",
        path: path.slice(0, 512),
        visitorId,
        ipHash: hashIp(forwarded),
        outcome: "ok",
        draft,
      },
    })
    .catch(() => undefined);
}

function visitorFor(request: Request): { id: string; isNew: boolean } {
  const existing = readCookie(request, VISITOR_COOKIE);
  if (existing && /^[a-f0-9]{32}$/.test(existing)) return { id: existing, isNew: false };
  return { id: randomBytes(16).toString("hex"), isNew: true };
}

function withVisitorCookie(headers: Headers, visitor: { id: string; isNew: boolean }, secure: boolean): void {
  if (!visitor.isNew) return;
  headers.append(
    "Set-Cookie",
    `${VISITOR_COOKIE}=${visitor.id}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`,
  );
}

async function serveLive(request: Request, slug: string, method: string): Promise<Response> {
  const demo = await loadLiveDemo(slug);
  if (!demo) return endedPage("not-found");
  const state = demoServability(demo, new Date(), areDemosDisabled());
  if (!state.servable) return endedPage(state.reason ?? "unpublished");

  const requested = siteFilePathFromRequest(new URL(request.url).pathname);
  const files = demo.manifest ?? {};
  const path = requested ? resolveSitePath(requested, (p) => Boolean(files[p])) : null;
  if (!path) return endedPage("not-found");
  const file = files[path];

  const headers = baseHeaders(false);
  headers.set("Content-Type", file.contentType || demoMimeType(path));
  headers.set("Content-Length", String(file.size));
  headers.set("Cache-Control", isHtmlPath(path) ? "private, no-cache" : "private, max-age=300");
  const secure = new URL(request.url).protocol === "https:";
  if (isHtmlPath(path)) {
    const visitor = visitorFor(request);
    withVisitorCookie(headers, visitor, secure);
    if (method === "GET") logView(demo.contentId, path, request, visitor.id, false);
  }
  if (method === "HEAD") return new Response(null, { status: 200, headers });

  const storage = await getUserStorageProvider(demo.ownerId);
  const body = await storage.getFileStream(file.key);
  return new Response(body, { status: 200, headers });
}

async function serveDraft(request: Request, token: string, method: string): Promise<Response> {
  const row = await prisma.demoPreviewToken.findUnique({
    where: { token },
    select: {
      expiresAt: true,
      userId: true,
      demo: {
        select: {
          contentId: true,
          slug: true,
          status: true,
          expiresAt: true,
          siteRootId: true,
          currentReleaseId: true,
          publishedAt: true,
          settings: true,
          content: { select: { ownerId: true, title: true, deletedAt: true } },
        },
      },
    },
  });
  // Only the owner's own token, and only while it lasts (D4).
  if (!row || !draftTokenUsable(row, new Date()) || row.demo.content.deletedAt || row.userId !== row.demo.content.ownerId) {
    return endedPage("not-found", true);
  }
  const demo: DemoRecord = {
    contentId: row.demo.contentId,
    ownerId: row.demo.content.ownerId,
    title: row.demo.content.title,
    slug: row.demo.slug,
    status: row.demo.status,
    expiresAt: row.demo.expiresAt,
    siteRootId: row.demo.siteRootId,
    currentReleaseId: row.demo.currentReleaseId,
    publishedAt: row.demo.publishedAt,
    settings: readDemoSettings(row.demo.settings),
  };
  if (demo.settings.toolchain) return serveToolchainDraft(request, demo, method);

  const site = await planDemoSite(demo);
  const entries = new Map(site.plan.entries.map((entry) => [entry.path, entry]));
  const requested = siteFilePathFromRequest(new URL(request.url).pathname);
  const path = requested ? resolveSitePath(requested, (p) => entries.has(p)) : null;
  const entry = path ? entries.get(path) : undefined;
  if (!path || !entry) return endedPage("not-found", true);

  const headers = baseHeaders(true);
  headers.set("Cache-Control", "no-store");
  const text = site.texts.get(entry.nodeId);
  if (text !== undefined) {
    headers.set("Content-Type", demoMimeType(path));
    if (isHtmlPath(path) && method === "GET") logView(demo.contentId, path, request, "owner-draft", true);
    return new Response(method === "HEAD" ? null : text, { status: 200, headers });
  }
  const file = site.files.get(entry.nodeId);
  if (!file) return endedPage("not-found", true);
  headers.set("Content-Type", demoMimeType(path, file.mimeType));
  if (method === "HEAD") return new Response(null, { status: 200, headers });
  const storage = await getUserStorageProvider(demo.ownerId, file.storageProvider as "r2" | "s3" | "vercel");
  return new Response(await storage.getFileStream(file.storageKey), { status: 200, headers });
}

/** Hop-by-hop and encoding headers never relayed (fetch already decoded the body). */
const DROPPED_UPSTREAM = new Set(["connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length", "set-cookie", "strict-transport-security"]);

const PAUSED_BAR = `<div id="dg-paused-bar" style="position:fixed;inset:auto 0 0 0;z-index:2147483647;padding:6px 12px;font:12px/1.4 system-ui,-apple-system,sans-serif;background:#1f1d1a;color:#ece9e4;text-align:center">Cloud session paused — this is the latest build. Start the dev server from the Live Demo tab to see unbuilt changes.</div>`;

function noBuildPage(): Response {
  const headers = baseHeaders(true);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>No build yet</title><style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,-apple-system,sans-serif}main{max-width:30rem;padding:2rem 1.25rem;text-align:center}p{opacity:.7}</style></head><body><main><h1>No build yet</h1><p>This demo has a build step. Build it on your Mac and publish with <code>garden publish-demo</code>, ask an AI to build it in the cloud workspace, or start the dev server from the Live Demo tab.</p></main></body></html>`;
  return new Response(html, { status: 200, headers });
}

async function serveToolchainDraft(request: Request, demo: DemoRecord, method: string): Promise<Response> {
  const workspace = demo.settings.workspace;
  const url = new URL(request.url);
  if (workspace.sessionId && workspace.serving && workspace.routeUrl && workspace.gateSecret) {
    try {
      const upstream = await fetch(`${workspace.routeUrl.replace(/\/$/, "")}${url.pathname}${url.search}`, {
        method,
        headers: { "x-dg-gate": workspace.gateSecret, accept: request.headers.get("accept") ?? "*/*" },
        redirect: "manual",
        signal: AbortSignal.timeout(20_000),
      });
      if (upstream.status !== 403) {
        const headers = baseHeaders(true);
        upstream.headers.forEach((value, key) => {
          if (!DROPPED_UPSTREAM.has(key.toLowerCase())) headers.set(key, value);
        });
        headers.set("Content-Security-Policy", DEMO_CSP);
        headers.set("Cache-Control", "no-store");
        if (url.pathname === "/" || isHtmlPath(url.pathname)) {
          if (method === "GET") {
            logView(demo.contentId, url.pathname, request, "owner-draft", true);
            void keepAliveFromDraft(demo).catch(() => undefined);
          }
        }
        return new Response(method === "HEAD" ? null : upstream.body, { status: upstream.status, headers });
      }
    } catch {
      // The session ended between the check and the request: fall through to the build.
    }
  }

  // Paused: the latest build, never a machine start.
  const release = demo.currentReleaseId
    ? await prisma.demoRelease.findUnique({ where: { id: demo.currentReleaseId }, select: { manifest: true } })
    : null;
  const files = (release?.manifest as { files?: CachedDemo["manifest"] } | null)?.files ?? null;
  if (!files) return noBuildPage();
  const requested = siteFilePathFromRequest(url.pathname);
  const path = requested ? resolveSitePath(requested, (p) => Boolean(files[p])) : null;
  if (!path) return endedPage("not-found", true);
  const file = files[path];
  const headers = baseHeaders(true);
  headers.set("Cache-Control", "no-store");
  headers.set("Content-Type", file.contentType || demoMimeType(path));
  if (method === "HEAD") return new Response(null, { status: 200, headers });
  const storage = await getUserStorageProvider(demo.ownerId);
  const body = await storage.getFileStream(file.key);
  if (!isHtmlPath(path)) return new Response(body, { status: 200, headers });
  if (method === "GET") logView(demo.contentId, path, request, "owner-draft", true);
  const html = await new Response(body).text();
  const withBar = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${PAUSED_BAR}</body>`) : `${html}${PAUSED_BAR}`;
  return new Response(withBar, { status: 200, headers });
}

/** Entry point for `app/demo-host/[[...path]]/route.ts`. */
export async function serveDemoRequest(request: Request): Promise<Response> {
  const match = classifyDemoHost(request.headers.get("host"), getDemoOrigin());
  // Not a demo host: this route does not exist here (it must never serve on DG's origin).
  if (match.kind === "none") return new Response("Not found", { status: 404 });
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    const headers = baseHeaders(match.kind === "draft");
    headers.set("Allow", "GET, HEAD");
    return new Response("Method not allowed", { status: 405, headers });
  }
  try {
    if (match.kind === "live" && match.slug) return await serveLive(request, match.slug, method);
    if (match.kind === "draft" && match.token) return await serveDraft(request, match.token, method);
    return endedPage("not-found", match.kind === "draft");
  } catch {
    const headers = baseHeaders(match.kind === "draft");
    headers.set("Cache-Control", "no-store");
    return new Response("This preview couldn't load. Try again in a moment.", { status: 502, headers });
  }
}

