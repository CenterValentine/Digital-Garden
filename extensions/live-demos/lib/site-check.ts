/**
 * garden_demo_check — the browser-free look at a demo (LIVE-DEMOS-PLAN §14.3).
 *
 * Reads the site's own files and reports what most often breaks a mockup:
 * a stylesheet, script or image that is referenced but isn't there, a link
 * to a page that doesn't exist, and pages missing a <title> or the mobile
 * viewport tag. It can't see layout or script errors — that is
 * garden_demo_render's job — but it needs no browser, so it works whenever
 * the render service is down.
 *
 * Pure. Pinned by `pnpm demos:tools:check`.
 */

import { resolveSitePath } from "./host";

export interface SiteCheckIssue {
  path: string;
  severity: "error" | "warn";
  message: string;
}

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\{\{|\$\{)/i;

/** Resolve a reference from `fromPath` to a site path ("css/site.css"), or null for external ones. */
export function resolveSiteReference(fromPath: string, ref: string): string | null {
  const raw = ref.trim().split("#")[0].split("?")[0];
  if (!raw || EXTERNAL.test(ref.trim())) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const base = decoded.startsWith("/") ? [] : fromPath.split("/").slice(0, -1);
  const parts = [...base];
  for (const segment of decoded.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return parts.join("/") + (decoded.endsWith("/") && parts.length ? "/" : "");
}

/** Every local reference in an HTML file: [kind, ref]. */
export function htmlReferences(html: string): Array<{ kind: "asset" | "page"; ref: string }> {
  const out: Array<{ kind: "asset" | "page"; ref: string }> = [];
  const tag = /<(link|script|img|source|video|audio|iframe|a)\b[^>]*>/gi;
  for (const match of html.matchAll(tag)) {
    const name = match[1].toLowerCase();
    const attr = name === "a" || name === "link" ? "href" : "src";
    const value = match[0].match(new RegExp(`\\b${attr}\\s*=\\s*(["'])(.*?)\\1`, "i"))?.[2];
    if (!value) continue;
    if (name === "link" && !/\brel\s*=\s*["'][^"']*(stylesheet|icon|manifest|preload)/i.test(match[0])) continue;
    out.push({ kind: name === "a" ? "page" : "asset", ref: value });
  }
  for (const match of html.matchAll(/\bsrcset\s*=\s*(["'])(.*?)\1/gi)) {
    for (const candidate of match[2].split(",")) {
      const ref = candidate.trim().split(/\s+/)[0];
      if (ref) out.push({ kind: "asset", ref });
    }
  }
  return out;
}

/** `url(...)` references in CSS. */
export function cssReferences(css: string): string[] {
  return [...css.matchAll(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi)].map((m) => m[2]);
}

export function checkDemoSite(files: Array<{ path: string; text?: string }>): SiteCheckIssue[] {
  const paths = new Set(files.map((f) => f.path));
  const has = (p: string) => paths.has(p);
  const issues: SiteCheckIssue[] = [];
  for (const file of files) {
    if (file.text === undefined) continue;
    const isHtml = /\.html?$/i.test(file.path);
    const refs = isHtml
      ? htmlReferences(file.text)
      : /\.css$/i.test(file.path)
        ? cssReferences(file.text).map((ref) => ({ kind: "asset" as const, ref }))
        : [];
    for (const { kind, ref } of refs) {
      const target = resolveSiteReference(file.path, ref);
      if (target === null) continue;
      const clean = target.endsWith("/") ? `${target}index.html` : target;
      const found = kind === "page" ? resolveSitePath(clean || "index.html", has) : has(clean) ? clean : null;
      if (!found) {
        issues.push({
          path: file.path,
          severity: kind === "asset" ? "error" : "warn",
          message: kind === "asset" ? `references "${ref}", which isn't in the site` : `links to "${ref}", a page that isn't in the site`,
        });
      }
    }
    if (isHtml) {
      if (!/<title>[^<]*\S[^<]*<\/title>/i.test(file.text)) issues.push({ path: file.path, severity: "warn", message: "has no <title>" });
      if (!/<meta[^>]+name\s*=\s*["']viewport["']/i.test(file.text)) {
        issues.push({ path: file.path, severity: "warn", message: "has no viewport meta tag, so phones will show it zoomed out" });
      }
    }
  }
  return issues;
}
