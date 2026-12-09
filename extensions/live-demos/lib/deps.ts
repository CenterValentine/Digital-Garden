/**
 * Demo dependencies: the trusted list (LIVE-DEMOS-PLAN §16, D40–D43, L2e).
 *
 * The list governs DEMO packages only. DG never installs, imports or runs one:
 * everything here reads package names, specs, lockfile TEXT and registry
 * metadata. The seed and the built-in denials live in this file and change
 * only by a reviewed PR; the admin setting holds additions and denials, each
 * HMAC-signed (./deps-signing.ts) and written by ONE server function
 * (../server/deps.ts → writeTrustList).
 *
 * Pure — no Prisma, no network, no crypto. Pinned by `pnpm demos:deps:check`.
 */

// ── Rules ──────────────────────────────────────────────────────────────────

/** A version younger than this is never installed or published (V17). */
export const RELEASE_AGE_DAYS = 7;
export const RELEASE_AGE_MS = RELEASE_AGE_DAYS * 24 * 60 * 60 * 1000;
/** Never auto-accepted: a package first published less than this long ago (§16.5). */
export const AUTO_ACCEPT_MIN_AGE_DAYS = 90;
/** The metadata bar (V18). */
export const METADATA_BAR = { firstPublishedYears: 2, weeklyDownloads: 1_000_000 } as const;
/** Look-alike names: within this many edits of a trusted name (§16.3). */
export const LOOK_ALIKE_DISTANCE = 2;

// ── The seed (§16.6, checked against the registry 2026-12-08) ──────────────

/** Exact names. */
export const SEED_PACKAGES: readonly string[] = [
  // Build and styling
  "vite", "typescript", "esbuild", "postcss", "autoprefixer", "tailwindcss", "sass",
  // Frameworks
  "react", "react-dom", "vue", "svelte", "preact", "solid-js", "lit", "alpinejs", "htmx.org",
  // Routing, state, data
  "react-router", "zustand", "jotai", "react-redux", "swr", "immer",
  // UI kits and primitives
  "antd", "bootstrap", "react-bootstrap", "daisyui", "cmdk", "vaul", "sonner",
  // The shadcn/ui set
  "clsx", "tailwind-merge", "class-variance-authority", "tw-animate-css", "tailwindcss-animate",
  // Icons
  "lucide-react", "react-icons",
  // Forms and validation
  "react-hook-form", "zod", "yup", "valibot", "react-day-picker",
  // Dates and utilities
  "date-fns", "dayjs", "luxon", "lodash-es", "nanoid", "uuid", "papaparse", "qrcode",
  // Charts
  "recharts", "chart.js", "react-chartjs-2", "d3", "echarts", "echarts-for-react", "apexcharts", "react-apexcharts",
  // Motion
  "motion", "framer-motion", "gsap", "lottie-web", "canvas-confetti",
  // Maps and 3D
  "leaflet", "react-leaflet", "maplibre-gl", "three",
  // Content
  "marked", "markdown-it", "react-markdown", "remark-gfm", "dompurify", "highlight.js", "prismjs", "shiki",
  // Layout and interaction
  "embla-carousel-react", "swiper",
  // Mock data
  "@faker-js/faker", "msw",
  // i18n
  "i18next", "react-i18next",
  // Vendor client SDKs (§15)
  "@stripe/stripe-js", "@stripe/react-stripe-js", "@segment/analytics-next", "@intercom/messenger-js-sdk",
];

/**
 * ★ scopes: every package in the scope is trusted, because only the scope's
 * organization can publish under it. Always a whole `@scope/*` — a name
 * PREFIX is never trust (anyone can publish `react-anything`).
 */
export const SEED_SCOPES: readonly string[] = [
  "@vitejs/*", "@tailwindcss/*", "@sveltejs/*", "@tanstack/*", "@reduxjs/*",
  "@radix-ui/*", "@headlessui/*", "@floating-ui/*", "@mui/*", "@emotion/*", "@mantine/*",
  "@heroicons/*", "@phosphor-icons/*", "@tabler/*", "@hookform/*",
  "@nivo/*", "@visx/*", "@react-spring/*", "@react-three/*", "@dnd-kit/*",
  "@fontsource/*", "@fontsource-variable/*", "@types/*",
];

/** The only seed package allowed to run install scripts. */
export const SEED_INSTALL_SCRIPTS: readonly string[] = ["esbuild"];

/**
 * Built-in denials: documented malicious typosquats (the 2017 `crossenv`
 * batch and the 2018 `flatmap-stream` payload). OSV.dev's MAL- records deny
 * the rest automatically at request time.
 */
export const BUILTIN_DENY: ReadonlyArray<{ name: string; reason: string }> = [
  { name: "crossenv", reason: "Malicious typosquat of cross-env (2017)." },
  { name: "cross-env.js", reason: "Malicious typosquat of cross-env (2017)." },
  { name: "d3.js", reason: "Malicious typosquat of d3 (2017)." },
  { name: "jquery.js", reason: "Malicious typosquat of jquery (2017)." },
  { name: "mongose", reason: "Malicious typosquat of mongoose (2017)." },
  { name: "babelcli", reason: "Malicious typosquat of babel-cli (2017)." },
  { name: "ffmepg", reason: "Malicious typosquat of ffmpeg (2017)." },
  { name: "nodesass", reason: "Malicious typosquat of node-sass (2017)." },
  { name: "noderequest", reason: "Malicious typosquat of request (2017)." },
  { name: "nodemailer.js", reason: "Malicious typosquat of nodemailer (2017)." },
  { name: "sqliter", reason: "Malicious typosquat of sqlite (2017)." },
  { name: "fabric-js", reason: "Malicious typosquat of fabric (2017)." },
  { name: "flatmap-stream", reason: "Carried the event-stream wallet-stealing payload (2018)." },
];

// ── Names, scopes and specs ───────────────────────────────────────────────

const NAME_RE = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
const SCOPE_PATTERN_RE = /^@[a-z0-9-~][a-z0-9-._~]*\/\*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** npm's own rules: lowercase, URL-safe, at most 214 characters. */
export function isPackageName(name: string): boolean {
  return typeof name === "string" && name.length > 0 && name.length <= 214 && NAME_RE.test(name);
}

/** `@scope/*` — the only pattern a list entry may use. */
export function isScopePattern(pattern: string): boolean {
  return SCOPE_PATTERN_RE.test(pattern);
}

export function isExactVersion(version: string): boolean {
  return SEMVER_RE.test(version);
}

/** Does `name` fall inside `@scope/*`? Only an exact scope match — never a prefix. */
export function inScope(name: string, pattern: string): boolean {
  if (!isScopePattern(pattern) || !name.startsWith("@")) return false;
  const slash = name.indexOf("/");
  return slash > 0 && name.slice(0, slash) === pattern.slice(0, -2);
}

/** Flat on purpose (`strict: false`). */
export interface SpecVerdict {
  ok: boolean;
  /** The registry package actually installed (an `npm:` alias resolves to its target). */
  target?: string;
  reason?: string;
}

const EXOTIC_SPEC_RE = /^(?:git\+|git:|github:|gitlab:|bitbucket:|gist:|https?:|file:|link:|workspace:|portal:|patch:|catalog:|jsr:)/i;

/**
 * Only registry packages (§16.2): git URLs, tarball URLs, `file:`, `link:`,
 * `workspace:` and GitHub shorthands are refused outright. An `npm:` alias is
 * judged by the package it really installs, so a trusted name can't smuggle
 * another one in.
 */
export function classifySpec(name: string, spec: unknown): SpecVerdict {
  if (!isPackageName(name)) return { ok: false, reason: `"${name}" isn't a valid npm package name.` };
  if (typeof spec !== "string") return { ok: false, reason: `${name}: the version must be a string.` };
  const value = spec.trim();
  if (value.startsWith("npm:")) {
    const rest = value.slice(4);
    const at = rest.lastIndexOf("@");
    const target = at > 0 ? rest.slice(0, at) : rest;
    const range = at > 0 ? rest.slice(at + 1) : "*";
    if (!isPackageName(target)) return { ok: false, reason: `${name}: "${value}" aliases something that isn't a registry package.` };
    const inner = classifySpec(target, range);
    return inner.ok ? { ok: true, target } : { ok: false, reason: `${name}: ${inner.reason}` };
  }
  if (EXOTIC_SPEC_RE.test(value) || value.includes("://")) {
    return { ok: false, reason: `${name}: "${value}" isn't a registry version. Demos install registry packages only — no git, tarball, file, link or workspace specs.` };
  }
  if (/^(?:\.{1,2}\/|\/|~\/)/.test(value) || /\.(?:tgz|tar\.gz|tar)$/i.test(value)) {
    return { ok: false, reason: `${name}: "${value}" points at a local file or tarball. Demos install registry packages only.` };
  }
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:#.*)?$/.test(value)) {
    return { ok: false, reason: `${name}: "${value}" is a GitHub shorthand. Demos install registry packages only.` };
  }
  return { ok: true, target: name };
}

// ── List entries and resolution ───────────────────────────────────────────

export type AutoAcceptClass = "types" | "scope" | "metadata";

export interface DepEntry {
  /** A package name, or `@scope/*`. */
  name: string;
  kind: "allow" | "deny";
  /** Only for an exact name: may it run preinstall/install/postinstall? */
  installScripts?: boolean;
  source: "owner" | "auto";
  autoClass?: AutoAcceptClass;
  /** Why (a denial's reason goes back to the AI). */
  reason?: string;
  at: string;
  /** A user id, or "auto". */
  by: string;
  /** HMAC over canonicalEntry() under DEMO_DEPS_SIGNING_KEY. */
  sig?: string;
}

/** The exact bytes an entry's signature covers. Every field that grants or limits trust is in it. */
export function canonicalEntry(entry: DepEntry): string {
  return JSON.stringify([
    "dg-demo-dep/v1",
    entry.name,
    entry.kind,
    entry.installScripts === true,
    entry.source,
    entry.autoClass ?? "",
    entry.reason ?? "",
    entry.at,
    entry.by,
  ]);
}

export type DepTrustVia = "seed" | "seed-scope" | "owner" | "owner-scope" | "auto" | "builtin-deny" | "denied";

/** Flat on purpose (`strict: false`). */
export interface DepTrust {
  status: "trusted" | "denied" | "unknown";
  via?: DepTrustVia;
  reason?: string;
  /** May it run install scripts? Only an exact entry that says so (or the seed's esbuild). */
  installScripts: boolean;
}

function entryMatches(entry: DepEntry, name: string): boolean {
  return entry.name === name || inScope(name, entry.name);
}

/**
 * Deny always wins: built-in denials, then the list's denials, then the seed,
 * then the list's approvals. `entries` must already be signature-checked.
 */
export function resolveDependencyTrust(name: string, entries: readonly DepEntry[]): DepTrust {
  if (!isPackageName(name)) return { status: "denied", via: "denied", reason: `"${name}" isn't a valid npm package name.`, installScripts: false };
  const builtin = BUILTIN_DENY.find((d) => d.name === name);
  if (builtin) return { status: "denied", via: "builtin-deny", reason: builtin.reason, installScripts: false };
  const denial = entries.find((e) => e.kind === "deny" && entryMatches(e, name));
  if (denial) return { status: "denied", via: "denied", reason: denial.reason || "The owner denied this package.", installScripts: false };
  if (SEED_PACKAGES.includes(name)) return { status: "trusted", via: "seed", installScripts: SEED_INSTALL_SCRIPTS.includes(name) };
  if (SEED_SCOPES.some((scope) => inScope(name, scope))) return { status: "trusted", via: "seed-scope", installScripts: false };
  const exact = entries.find((e) => e.kind === "allow" && e.name === name);
  if (exact) return { status: "trusted", via: exact.source === "auto" ? "auto" : "owner", installScripts: exact.installScripts === true };
  const scoped = entries.find((e) => e.kind === "allow" && inScope(name, e.name));
  if (scoped) return { status: "trusted", via: scoped.source === "auto" ? "auto" : "owner-scope", installScripts: false };
  return { status: "unknown", installScripts: false };
}

/** Exact trusted names (seed + approvals), for look-alike checks. */
export function trustedNames(entries: readonly DepEntry[]): string[] {
  const names = new Set<string>(SEED_PACKAGES);
  for (const e of entries) if (e.kind === "allow" && !isScopePattern(e.name)) names.add(e.name);
  return [...names];
}

/** Packages allowed to run install scripts (for pnpm's allowBuilds). */
export function installScriptAllowList(entries: readonly DepEntry[]): string[] {
  const names = new Set<string>(SEED_INSTALL_SCRIPTS);
  for (const e of entries) if (e.kind === "allow" && e.installScripts === true && !isScopePattern(e.name)) names.add(e.name);
  for (const e of entries) if (e.kind === "deny") names.delete(e.name);
  return [...names].sort();
}

// ── Look-alikes ────────────────────────────────────────────────────────────

export function editDistance(a: string, b: string, cap = LOOK_ALIKE_DISTANCE + 1): number {
  if (Math.abs(a.length - b.length) >= cap) return cap;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const value = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row.push(value);
      if (value < best) best = value;
    }
    if (best >= cap) return cap;
    prev = row;
  }
  return Math.min(prev[b.length], cap);
}

function bare(name: string): string {
  return name.startsWith("@") ? name.slice(name.indexOf("/") + 1) : name;
}

function squash(name: string): string {
  return name.replace(/[-._]/g, "");
}

/**
 * The trusted name this one imitates, if any: within LOOK_ALIKE_DISTANCE edits,
 * the same once separators are dropped (`lodashes`), or a trusted bare name
 * under a foreign scope (`@evil/react`). The real threat is a README telling
 * the AI to request one (prompt injection).
 */
export function lookAlikeOf(name: string, trusted: readonly string[]): string | undefined {
  // A trusted name imitates nothing (`preact` and `react` are both real).
  if (trusted.includes(name)) return undefined;
  for (const candidate of trusted) {
    if (candidate === name) continue;
    if (editDistance(name, candidate) <= LOOK_ALIKE_DISTANCE) return candidate;
    if (squash(name) === squash(candidate)) return candidate;
    if (name.startsWith("@") && !candidate.startsWith("@") && bare(name) === candidate) return candidate;
  }
  return undefined;
}

// ── Registry signals and auto-accept (§16.5) ──────────────────────────────

export interface PackageSignals {
  name: string;
  exists: boolean;
  firstPublished?: string;
  latest?: string;
  latestPublished?: string;
  weeklyDownloads?: number;
  /** The latest version carries npm provenance (a signed build attestation). */
  provenance?: boolean;
  /** The latest version runs preinstall/install/postinstall. */
  installScripts?: boolean;
  deprecated?: string;
  /** OSV ids ever recorded as malicious (MAL-…). */
  malicious: string[];
  /** OSV ids at high or critical that affect the latest version. */
  openHighOrCritical: string[];
  advisoriesChecked: boolean;
  /** A trusted name this one is close to. */
  lookAlike?: string;
  error?: string;
}

export interface AutoAcceptDecision {
  accept: boolean;
  /** Malicious per OSV: denied automatically (deny always wins). */
  deny: boolean;
  autoClass?: AutoAcceptClass;
  /** Why not (or why denied), for the owner and the AI. */
  reasons: string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * May a request be trusted without the owner? `@types/*` and the metadata bar
 * only — a trusted scope already resolves as trusted without a request. Never:
 * install scripts, under 90 days old, anything malicious.
 */
export function autoAcceptDecision(signals: PackageSignals, now: Date): AutoAcceptDecision {
  const reasons: string[] = [];
  if (signals.malicious.length) {
    return { accept: false, deny: true, reasons: [`OSV.dev records it as malicious (${signals.malicious.slice(0, 3).join(", ")}).`] };
  }
  if (!signals.exists) return { accept: false, deny: false, reasons: [signals.error || "It isn't on the npm registry."] };
  const first = signals.firstPublished ? Date.parse(signals.firstPublished) : NaN;
  const ageDays = Number.isFinite(first) ? (now.getTime() - first) / DAY_MS : 0;
  if (signals.installScripts) reasons.push("It runs install scripts.");
  if (ageDays < AUTO_ACCEPT_MIN_AGE_DAYS) reasons.push(`It was first published less than ${AUTO_ACCEPT_MIN_AGE_DAYS} days ago.`);
  if (!signals.advisoriesChecked) reasons.push("OSV.dev couldn't be checked.");
  if (signals.lookAlike) reasons.push(`Its name is close to the trusted "${signals.lookAlike}".`);
  if (signals.deprecated) reasons.push("It's deprecated.");
  if (signals.openHighOrCritical.length) reasons.push(`Open high/critical advisories: ${signals.openHighOrCritical.slice(0, 3).join(", ")}.`);
  const hardStop = reasons.length > 0;

  if (signals.name.startsWith("@types/")) {
    return hardStop ? { accept: false, deny: false, reasons } : { accept: true, deny: false, autoClass: "types", reasons: [] };
  }
  if (ageDays < METADATA_BAR.firstPublishedYears * 365) reasons.push(`It's younger than ${METADATA_BAR.firstPublishedYears} years.`);
  if ((signals.weeklyDownloads ?? 0) < METADATA_BAR.weeklyDownloads) reasons.push("Fewer than 1 M weekly downloads.");
  if (!signals.provenance) reasons.push("Its latest version has no npm provenance.");
  return reasons.length ? { accept: false, deny: false, reasons } : { accept: true, deny: false, autoClass: "metadata", reasons: [] };
}

// ── Lockfiles (read as TEXT — never installed) ────────────────────────────

export const LOCKFILE_NAMES = ["pnpm-lock.yaml", "package-lock.json"] as const;
export const UNSUPPORTED_LOCKFILES = ["yarn.lock", "bun.lock", "bun.lockb", "npm-shrinkwrap.json"] as const;

export interface LockedPackage {
  name: string;
  version: string;
  /** From the npm registry (not git, a tarball URL, or a local link). */
  registry: boolean;
  /** npm's lockfile records this; pnpm 9's doesn't. */
  installScript?: boolean;
}

export interface ParsedLockfile {
  packages: LockedPackage[];
  error?: string;
}

function splitNameVersion(key: string): { name: string; version: string } | null {
  const at = key.lastIndexOf("@");
  if (at <= 0) return null;
  return { name: key.slice(0, at), version: key.slice(at + 1) };
}

function parsePackageLock(text: string): ParsedLockfile {
  let doc: { lockfileVersion?: number; packages?: Record<string, { version?: string; resolved?: string; link?: boolean; inBundle?: boolean; hasInstallScript?: boolean; name?: string }> };
  try {
    doc = JSON.parse(text);
  } catch {
    return { packages: [], error: "package-lock.json isn't valid JSON." };
  }
  if (!doc.packages || (doc.lockfileVersion ?? 1) < 2) {
    return { packages: [], error: "package-lock.json is the old v1 format. Regenerate it with npm 7 or later (or use pnpm)." };
  }
  const out: LockedPackage[] = [];
  for (const [path, info] of Object.entries(doc.packages)) {
    if (!path || info.inBundle) continue;
    const marker = path.lastIndexOf("node_modules/");
    if (marker < 0) {
      // A workspace package or a link outside node_modules: not from the registry.
      out.push({ name: info.name || path, version: info.version || "", registry: false });
      continue;
    }
    const name = info.name || path.slice(marker + "node_modules/".length);
    const version = info.version || "";
    const registry =
      !info.link &&
      isExactVersion(version) &&
      (info.resolved === undefined || info.resolved.startsWith("https://registry.npmjs.org/"));
    out.push({ name, version, registry, installScript: info.hasInstallScript === true });
  }
  return { packages: out };
}

function parsePnpmLock(text: string): ParsedLockfile {
  if (!/^lockfileVersion:\s*['"]?\d/m.test(text)) return { packages: [], error: "pnpm-lock.yaml has no lockfileVersion." };
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^packages:\s*$/.test(line));
  if (start < 0) return { packages: [] };
  const out: LockedPackage[] = [];
  let current: LockedPackage | null = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\S/.test(line)) break; // the next top-level key
    const key = /^ {2}(['"]?)(.+?)\1:\s*(?:\{.*\})?\s*$/.exec(line);
    if (key && !line.startsWith("   ")) {
      const raw = key[2].replace(/^\//, "").replace(/\(.*$/, "");
      const parts = splitNameVersion(raw);
      if (!parts) continue;
      current = { name: parts.name, version: parts.version, registry: isExactVersion(parts.version) };
      out.push(current);
      continue;
    }
    if (current && /^ {4}resolution:/.test(line) && /\b(?:tarball|repo|commit|directory|type):/.test(line)) {
      current.registry = false;
    }
    if (current && /^ {4}requiresBuild:\s*true/.test(line)) current.installScript = true;
  }
  return { packages: out };
}

export function parseLockfile(fileName: string, text: string): ParsedLockfile {
  if (fileName === "package-lock.json") return parsePackageLock(text);
  if (fileName === "pnpm-lock.yaml") return parsePnpmLock(text);
  return { packages: [], error: `${fileName} isn't supported. Use pnpm (pnpm-lock.yaml) or npm (package-lock.json).` };
}

// ── CDN imports (V16) ─────────────────────────────────────────────────────

export interface CdnRef {
  url: string;
  host: string;
  name?: string;
  version?: string;
  exact: boolean;
  /** An npm package. GitHub-backed paths (`/gh/`) are not. */
  registry: boolean;
}

const CDN_URL_RE = /https?:\/\/(cdn\.jsdelivr\.net|unpkg\.com|esm\.sh|cdnjs\.cloudflare\.com)(\/[^\s"'`<>)\\]*)/g;

function nameAtVersion(path: string): { name?: string; version?: string } {
  const segments = path.split("/").filter(Boolean);
  if (!segments.length) return {};
  let head = segments[0];
  if (head.startsWith("@") && segments[1]) head = `${head}/${segments[1]}`;
  head = head.replace(/^\*/, "");
  const at = head.lastIndexOf("@");
  if (at > 0) return { name: head.slice(0, at).toLowerCase(), version: decodeURIComponent(head.slice(at + 1)) };
  return { name: head.toLowerCase() };
}

/** npm packages a page loads from a public CDN, mapped to `name@version`. */
export function findCdnRefs(text: string): CdnRef[] {
  const refs: CdnRef[] = [];
  for (const match of text.matchAll(CDN_URL_RE)) {
    const host = match[1];
    const path = match[2].split(/[?#]/)[0];
    const url = match[0];
    let target: { name?: string; version?: string } | null = null;
    let registry = true;
    if (host === "cdn.jsdelivr.net") {
      if (path.startsWith("/npm/")) target = nameAtVersion(path.slice(5));
      else if (path.startsWith("/gh/") || path.startsWith("/combine/")) registry = false;
      else continue;
    } else if (host === "unpkg.com") {
      target = nameAtVersion(path);
    } else if (host === "esm.sh") {
      const rest = path.replace(/^\/(?:v\d+|stable)\//, "/");
      if (/^\/(?:gh|pr|jsr|tsx|run)\b/.test(rest)) registry = false;
      else target = nameAtVersion(rest);
    } else {
      const libs = /^\/ajax\/libs\/([^/]+)\/([^/]+)/.exec(path);
      if (!libs) continue;
      target = { name: libs[1].toLowerCase(), version: libs[2] };
    }
    if (target && target.name && !isPackageName(target.name)) registry = false;
    const version = target?.version;
    refs.push({ url, host, name: target?.name, version, exact: !!version && isExactVersion(version), registry });
  }
  return refs;
}

// ── The publish check (§16.2) ─────────────────────────────────────────────

export interface DependencyIssue {
  severity: "block" | "warn";
  code: string;
  message: string;
  name?: string;
  path?: string;
}

export interface DependencyCheckInput {
  /** The demo's top-level package.json text, if any. */
  packageJson?: string;
  /** The demo's lockfile, if any. */
  lockfile?: { name: string; text: string };
  /** An unsupported lockfile present (yarn.lock, bun.lock…). */
  unsupportedLockfile?: string;
  toolchain: boolean;
  /** Signature-checked list entries. */
  entries: readonly DepEntry[];
  /** `name@version` → publish time (ISO); null = the registry couldn't say. */
  publishTimes: ReadonlyMap<string, string | null>;
  /** Site files' text, for CDN imports. */
  files: ReadonlyArray<{ path: string; text?: string }>;
  now: Date;
}

export const REQUEST_HINT = "Request it with garden_dependency_request (the owner approves in Admin → Live Demos → Dependencies).";

const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const;

/** Direct dependencies as `{name, spec}` — or an error when package.json can't be read. */
export function directDependencies(packageJson: string): { deps: Array<{ name: string; spec: unknown; field: string }>; error?: string } {
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(packageJson) as Record<string, unknown>;
  } catch {
    return { deps: [], error: "package.json isn't valid JSON." };
  }
  const deps: Array<{ name: string; spec: unknown; field: string }> = [];
  for (const field of DEP_FIELDS) {
    const block = doc[field];
    if (!block || typeof block !== "object") continue;
    for (const [name, spec] of Object.entries(block as Record<string, unknown>)) deps.push({ name, spec, field });
  }
  return { deps };
}

/** Judge one direct dependency against the list. Shared by publish and the before-command check. */
export function judgeDirectDependency(name: string, spec: unknown, entries: readonly DepEntry[]): DependencyIssue | null {
  const verdict = classifySpec(name, spec);
  if (!verdict.ok) return { severity: "block", code: "not-registry", name, message: verdict.reason! };
  const target = verdict.target!;
  const trust = resolveDependencyTrust(target, entries);
  if (trust.status === "denied") {
    return { severity: "block", code: "dependency-denied", name: target, message: `${target} is denied: ${trust.reason} Pick another package.` };
  }
  if (trust.status === "unknown") {
    return { severity: "block", code: "dependency-untrusted", name: target, message: `${target} isn't on the trusted list. ${REQUEST_HINT}` };
  }
  return null;
}

export function versionKey(name: string, version: string): string {
  return `${name}@${version}`;
}

function ageIssue(name: string, version: string, times: ReadonlyMap<string, string | null>, now: Date, where: string): DependencyIssue | null {
  const published = times.get(versionKey(name, version));
  if (!published) {
    return { severity: "block", code: "release-age-unknown", name, message: `Couldn't confirm when ${name}@${version} (${where}) was published. Try publishing again in a minute.` };
  }
  const age = now.getTime() - Date.parse(published);
  if (!(age >= RELEASE_AGE_MS)) {
    return {
      severity: "block",
      code: "too-young",
      name,
      message: `${name}@${version} (${where}) was published less than ${RELEASE_AGE_DAYS} days ago. New releases wait ${RELEASE_AGE_DAYS} days (hijacked versions are usually caught by then). Pin an older version.`,
    };
  }
  return null;
}

/** Every `name@version` whose publish time the check needs. */
export function versionsToCheck(input: Pick<DependencyCheckInput, "lockfile" | "files">): Array<{ name: string; version: string }> {
  const out = new Map<string, { name: string; version: string }>();
  if (input.lockfile) {
    for (const p of parseLockfile(input.lockfile.name, input.lockfile.text).packages) {
      if (p.registry) out.set(versionKey(p.name, p.version), { name: p.name, version: p.version });
    }
  }
  for (const file of input.files) {
    if (file.text === undefined) continue;
    for (const ref of findCdnRefs(file.text)) {
      if (ref.registry && ref.exact && ref.name) out.set(versionKey(ref.name, ref.version!), { name: ref.name, version: ref.version! });
    }
  }
  return [...out.values()];
}

/**
 * The publish check — the one that holds whatever happened on a Mac (§16.2):
 * untrusted or denied direct dependencies, non-registry specs, a toolchain
 * demo without a lockfile, locked versions younger than the release age,
 * install scripts the list doesn't allow, and CDN imports (V16).
 */
export function checkDemoDependencies(input: DependencyCheckInput): DependencyIssue[] {
  const issues: DependencyIssue[] = [];
  const { entries, now } = input;

  if (input.packageJson !== undefined) {
    const direct = directDependencies(input.packageJson);
    if (direct.error) issues.push({ severity: "block", code: "package-json", path: "package.json", message: direct.error });
    for (const dep of direct.deps) {
      const issue = judgeDirectDependency(dep.name, dep.spec, entries);
      if (issue) issues.push({ ...issue, path: "package.json" });
    }
  }

  if (input.toolchain) {
    if (input.unsupportedLockfile && !input.lockfile) {
      issues.push({ severity: "block", code: "lockfile-unsupported", path: input.unsupportedLockfile, message: `${input.unsupportedLockfile} isn't supported. Use pnpm (pnpm-lock.yaml) or npm (package-lock.json).` });
    } else if (!input.lockfile) {
      issues.push({ severity: "block", code: "needs-lockfile", message: "A toolchain demo needs a lockfile (pnpm-lock.yaml or package-lock.json) to publish, so every installed version can be checked. Run the install and keep the lockfile." });
    }
  }

  if (input.lockfile) {
    const parsed = parseLockfile(input.lockfile.name, input.lockfile.text);
    if (parsed.error) issues.push({ severity: "block", code: "lockfile", path: input.lockfile.name, message: parsed.error });
    for (const p of parsed.packages) {
      if (!p.registry) {
        issues.push({ severity: "block", code: "not-registry", name: p.name, path: input.lockfile.name, message: `${p.name} is locked to something that isn't a registry release (${p.version || "a link"}). Demos install registry packages only.` });
        continue;
      }
      const trust = resolveDependencyTrust(p.name, entries);
      if (trust.status === "denied") {
        issues.push({ severity: "block", code: "dependency-denied", name: p.name, path: input.lockfile.name, message: `${p.name} (installed by another package) is denied: ${trust.reason}` });
        continue;
      }
      if (p.installScript && !trust.installScripts) {
        issues.push({ severity: "block", code: "install-script", name: p.name, path: input.lockfile.name, message: `${p.name} ran an install script, which the trusted list doesn't allow for it. Install with pnpm (the demo's pnpm-workspace.yaml blocks unapproved scripts).` });
      }
      const age = ageIssue(p.name, p.version, input.publishTimes, now, input.lockfile.name);
      if (age) issues.push({ ...age, path: input.lockfile.name });
    }
  }

  const seenCdn = new Set<string>();
  for (const file of input.files) {
    if (file.text === undefined) continue;
    for (const ref of findCdnRefs(file.text)) {
      const key = `${file.path}|${ref.name ?? ref.url}|${ref.version ?? ""}`;
      if (seenCdn.has(key)) continue;
      seenCdn.add(key);
      if (!ref.registry || !ref.name) {
        issues.push({ severity: "block", code: "cdn-not-registry", path: file.path, message: `${file.path} loads ${ref.url}, which isn't an npm package release. Load a package from jsDelivr /npm/, unpkg or esm.sh instead.` });
        continue;
      }
      const trust = resolveDependencyTrust(ref.name, entries);
      if (trust.status === "denied") {
        issues.push({ severity: "block", code: "dependency-denied", name: ref.name, path: file.path, message: `${file.path} loads ${ref.name}, which is denied: ${trust.reason}` });
        continue;
      }
      if (trust.status === "unknown") {
        issues.push({ severity: "block", code: "dependency-untrusted", name: ref.name, path: file.path, message: `${file.path} loads ${ref.name} from ${ref.host}, which isn't on the trusted list. ${REQUEST_HINT}` });
        continue;
      }
      if (!ref.exact) {
        issues.push({ severity: "warn", code: "cdn-unpinned", name: ref.name, path: file.path, message: `${file.path} loads ${ref.name} without an exact version, so it follows "latest" and its release age can't be checked. Pin it (e.g. ${ref.name}@1.2.3).` });
        continue;
      }
      const age = ageIssue(ref.name, ref.version!, input.publishTimes, now, file.path);
      if (age) issues.push({ ...age, path: file.path });
    }
  }
  return issues;
}

// ── The demo's own pnpm settings (§16.2, pnpm 11) ─────────────────────────

export const PNPM_WORKSPACE_FILE = "pnpm-workspace.yaml";
export const PNPM_BLOCK_START = "# >>> garden-managed dependency rules — the garden rewrites this block >>>";
export const PNPM_BLOCK_END = "# <<< garden-managed <<<";

/** Top-level keys the garden owns; a copy outside the block is removed (YAML can't hold a key twice). */
export const PNPM_MANAGED_KEYS = [
  "minimumReleaseAge",
  "minimumReleaseAgeExclude",
  "minimumReleaseAgeStrict",
  "trustPolicy",
  "trustPolicyExclude",
  "blockExoticSubdeps",
  "strictDepBuilds",
  "allowBuilds",
  "dangerouslyAllowAllBuilds",
  "onlyBuiltDependencies",
  "neverBuiltDependencies",
] as const;

export function managedPnpmBlock(allowBuilds: readonly string[]): string {
  const builds = [...allowBuilds].sort().map((name) => `  ${name.startsWith("@") ? `'${name}'` : name}: true`);
  return [
    PNPM_BLOCK_START,
    `minimumReleaseAge: ${RELEASE_AGE_DAYS * 24 * 60}`,
    "minimumReleaseAgeStrict: true",
    "trustPolicy: no-downgrade",
    "blockExoticSubdeps: true",
    "strictDepBuilds: true",
    builds.length ? "allowBuilds:" : "allowBuilds: {}",
    ...builds,
    PNPM_BLOCK_END,
  ].join("\n");
}

/** Write (or rewrite) the managed block; the rest of the file is the demo's own. */
export function applyManagedPnpmBlock(existing: string | undefined, allowBuilds: readonly string[]): string {
  const block = managedPnpmBlock(allowBuilds);
  const lines = (existing ?? "").split(/\r?\n/);
  const kept: string[] = [];
  let inBlock = false;
  let dropping = false;
  for (const line of lines) {
    if (line.trim() === PNPM_BLOCK_START) {
      inBlock = true;
      continue;
    }
    if (inBlock) {
      if (line.trim() === PNPM_BLOCK_END) inBlock = false;
      continue;
    }
    const top = /^([A-Za-z][\w-]*)\s*:/.exec(line);
    if (top) dropping = (PNPM_MANAGED_KEYS as readonly string[]).includes(top[1]);
    else if (dropping && !(/^\s/.test(line) || /^-\s/.test(line) || line.trim() === "")) dropping = false;
    if (!dropping) kept.push(line);
  }
  const own = kept.join("\n").replace(/\n+$/, "");
  return own.trim() ? `${own}\n\n${block}\n` : `${block}\n`;
}

// ── Requests (§16.3) ──────────────────────────────────────────────────────

export type DependencyRequestStatus = "pending" | "approved" | "denied" | "auto-approved" | "auto-denied" | "revoked";

export interface DependencyRequest {
  id: string;
  name: string;
  reason: string;
  demos: Array<{ id: string; title: string }>;
  requestedBy: string;
  at: string;
  status: DependencyRequestStatus;
  decidedAt?: string;
  /** A denial's reason, returned to the AI so it picks something else. */
  decisionReason?: string;
  signals?: PackageSignals;
}

/** `Dependency requests: chart.js approved · lodash-es pending` (empty when none). */
export function dependencyStatusLine(requests: ReadonlyArray<Pick<DependencyRequest, "name" | "status" | "decisionReason">>): string {
  if (!requests.length) return "";
  const word: Record<DependencyRequestStatus, string> = {
    pending: "pending",
    approved: "approved",
    "auto-approved": "approved",
    denied: "denied",
    "auto-denied": "denied",
    revoked: "revoked",
  };
  return `Dependency requests: ${requests.map((r) => `${r.name} ${word[r.status]}${(r.status === "denied" || r.status === "auto-denied") && r.decisionReason ? ` (${r.decisionReason})` : ""}`).join(" · ")}`;
}

/** The rules in one paragraph, for ai-guidance.ts (desktop Claude Code reads the same text). */
export const DEPENDENCY_RULES_TEXT = [
  "Dependencies: only packages on the garden's trusted list (common UI, chart, state, form and build packages; whole scopes such as @radix-ui/* and @types/*).",
  `Registry packages only — no git, tarball, file or link specs. New versions wait ${RELEASE_AGE_DAYS} days; install scripts run only for packages the list allows (esbuild).`,
  "Use pnpm and keep pnpm-lock.yaml: a toolchain demo needs its lockfile to publish. The garden manages a block in pnpm-workspace.yaml — leave it alone.",
  "CDN imports (jsDelivr, unpkg, esm.sh, cdnjs) follow the same list; pin an exact version.",
  "For a package not on the list, call garden_dependency_request {name, reason, demoId}. Don't poll: later demo results say when it's approved; a denial carries the owner's reason — pick another package instead of asking again.",
].join(" ");
