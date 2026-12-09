/**
 * `pnpm demos:deps:check` — the demo dependency trust list
 * (LIVE-DEMOS-PLAN §16, D40–D43, L2e).
 *
 *   1. Specs: registry packages only (no git, URL, tarball, file, link,
 *      workspace or GitHub shorthand); an `npm:` alias is judged by its target.
 *   2. Resolution: deny always wins; scope trust is a whole `@scope/*`, never a
 *      name prefix; install scripts only where an exact entry (or esbuild) says.
 *   3. Signatures: a bad signature fails the list closed to the seed (denials
 *      kept); a missing key = seed only.
 *   4. Auto-accept: only §16.5's classes; install scripts, < 90 days and
 *      look-alikes never; malicious → denied.
 *   5. Look-alikes, lockfiles (as TEXT), CDN imports (V16).
 *   6. The publish check: untrusted / denied / non-registry / too young /
 *      unknown age / unapproved install scripts block; a toolchain demo needs
 *      a lockfile.
 *   7. The managed pnpm-workspace.yaml block (pnpm 11 settings).
 *   8. Source: ONE writer (only the admin route and the request flow reach
 *      it; no MCP, chat or gateway path approves); fresh sign-in; DG never
 *      installs or imports a demo package; cloud workspaces start
 *      deny-by-default; both publish paths run the check.
 *
 * Mutation-tested (see the PR).
 */

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  AUTO_ACCEPT_MIN_AGE_DAYS,
  BUILTIN_DENY,
  RELEASE_AGE_DAYS,
  SEED_PACKAGES,
  SEED_SCOPES,
  applyManagedPnpmBlock,
  autoAcceptDecision,
  checkDemoDependencies,
  classifySpec,
  dependencyStatusLine,
  findCdnRefs,
  inScope,
  installScriptAllowList,
  isScopePattern,
  lookAlikeOf,
  managedPnpmBlock,
  parseLockfile,
  resolveDependencyTrust,
  trustedNames,
  versionsToCheck,
  type DepEntry,
  type PackageSignals,
} from "../extensions/live-demos/lib/deps";
import { entrySignatureValid, signEntry, usableSigningKey, verifyEntries } from "../extensions/live-demos/lib/deps-signing";
import { WORKSPACE_NETWORK_POLICY } from "../extensions/live-demos/lib/workspace-policy";

let passed = 0;
function check(name: string, fn: () => void): void {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
const read = (path: string) => readFileSync(path, "utf8");
const KEY = "k".repeat(40);
const NOW = new Date("2026-12-08T12:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
function entry(partial: Partial<DepEntry> & { name: string }): DepEntry {
  return { kind: "allow", source: "owner", at: daysAgo(1), by: "owner-id", ...partial };
}
function signed(partial: Partial<DepEntry> & { name: string }): DepEntry {
  const e = entry(partial);
  return { ...e, sig: signEntry(e, KEY) };
}

// ── 1. Specs ───────────────────────────────────────────────────────────────
console.log("1. specs");
check("registry versions pass; git, URLs, tarballs, file, link, workspace and GitHub shorthands are refused", () => {
  for (const ok of ["^4.4.0", "4.4.0", "~1.2", "latest", "*", ">=1 <2", "1.x"]) assert.ok(classifySpec("chart.js", ok).ok, ok);
  for (const bad of [
    "git+https://github.com/a/b.git",
    "git://github.com/a/b",
    "github:a/b",
    "https://example.com/x.tgz",
    "http://registry.npmjs.org/x/-/x-1.0.0.tgz",
    "file:../x",
    "link:../x",
    "workspace:*",
    "a/b",
    "a/b#main",
    "./vendor/x.tgz",
    "catalog:",
    "portal:../x",
    "ssh://git@github.com/a/b",
    "svn://example.com/repo",
  ]) {
    assert.equal(classifySpec("chart.js", bad).ok, false, bad);
  }
  assert.equal(classifySpec("Chart.JS", "1.0.0").ok, false, "names are lowercase");
});
check("an npm: alias is judged by the package it really installs", () => {
  assert.deepEqual(classifySpec("react", "npm:evil-react@1.0.0"), { ok: true, target: "evil-react" });
  assert.equal(classifySpec("react", "npm:@scope/x@^1").target, "@scope/x");
  assert.equal(classifySpec("react", "npm:git+https://x").ok, false);
});

// ── 2. Resolution ──────────────────────────────────────────────────────────
console.log("2. resolution");
check("the seed and ★ scopes are trusted; unknown names are not", () => {
  assert.equal(resolveDependencyTrust("react", []).status, "trusted");
  assert.equal(resolveDependencyTrust("@radix-ui/react-dialog", []).via, "seed-scope");
  assert.equal(resolveDependencyTrust("@types/node", []).status, "trusted");
  assert.equal(resolveDependencyTrust("left-pad", []).status, "unknown");
  // §16.6's table: changed only by a reviewed PR, so a count change must be deliberate here too.
  assert.equal(SEED_PACKAGES.length, 84, "seed packages");
  assert.equal(SEED_SCOPES.length, 23, "seed scopes");
  assert.ok(SEED_SCOPES.every(isScopePattern) && new Set(SEED_PACKAGES).size === SEED_PACKAGES.length);
});
check("scope trust is a whole @scope/* — never a name prefix", () => {
  assert.equal(resolveDependencyTrust("@radix-uix/react-dialog", []).status, "unknown");
  assert.equal(resolveDependencyTrust("react-anything", []).status, "unknown");
  assert.equal(resolveDependencyTrust("@types-evil/node", []).status, "unknown");
  assert.equal(inScope("@radix-ui", "@radix-ui/*"), false);
  for (const bad of ["react*", "react-*", "@radix-ui", "@radix-ui/react-*", "*"]) assert.equal(isScopePattern(bad), false, bad);
  assert.equal(resolveDependencyTrust("react-evil", [entry({ name: "react*" })]).status, "unknown", "a prefix entry grants nothing");
});
check("deny always wins: built-in, then the list's denials — over the seed and scopes", () => {
  assert.equal(resolveDependencyTrust("crossenv", [entry({ name: "crossenv" })]).status, "denied");
  assert.equal(resolveDependencyTrust("react", [entry({ name: "react", kind: "deny", reason: "no" })]).status, "denied");
  assert.equal(resolveDependencyTrust("@mui/material", [entry({ name: "@mui/*", kind: "deny", reason: "no" })]).status, "denied");
  const both = resolveDependencyTrust("chart.js", [entry({ name: "chart.js" }), entry({ name: "chart.js", kind: "deny", reason: "pick recharts" })]);
  assert.equal(both.status, "denied");
  assert.equal(both.reason, "pick recharts", "the owner's reason goes back to the AI");
  assert.ok(BUILTIN_DENY.length >= 10);
});
check("install scripts: esbuild in the seed, an exact entry that says so — never a scope", () => {
  assert.equal(resolveDependencyTrust("esbuild", []).installScripts, true);
  assert.equal(resolveDependencyTrust("vite", []).installScripts, false);
  assert.equal(resolveDependencyTrust("sharp", [entry({ name: "sharp", installScripts: true })]).installScripts, true);
  assert.equal(resolveDependencyTrust("@acme/x", [entry({ name: "@acme/*", installScripts: true })]).installScripts, false);
  assert.deepEqual(installScriptAllowList([entry({ name: "sharp", installScripts: true }), entry({ name: "@acme/*", installScripts: true })]), ["esbuild", "sharp"]);
  assert.deepEqual(installScriptAllowList([entry({ name: "esbuild", kind: "deny", reason: "x" })]), [], "a denial removes it");
});

// ── 3. Signatures ──────────────────────────────────────────────────────────
console.log("3. signatures");
check("a signed entry verifies; changing any trust-bearing field breaks it", () => {
  const good = signed({ name: "chart.js" });
  assert.ok(entrySignatureValid(good, KEY));
  assert.ok(!entrySignatureValid(good, "x".repeat(40)), "another key");
  for (const tamper of [{ name: "chart-js" }, { kind: "deny" as const }, { installScripts: true }, { source: "auto" as const }, { by: "someone" }, { at: daysAgo(2) }]) {
    assert.ok(!entrySignatureValid({ ...good, ...tamper }, KEY), JSON.stringify(tamper));
  }
  assert.ok(!entrySignatureValid({ ...good, sig: undefined }, KEY));
});
check("one bad signature fails the list closed: approvals dropped, denials kept", () => {
  const list = [signed({ name: "left-pad" }), signed({ name: "lodash", kind: "deny", reason: "x" }), { ...entry({ name: "evil-pkg" }), sig: "forged" }];
  const v = verifyEntries(list, KEY);
  assert.equal(v.failedClosed, true);
  assert.deepEqual(v.entries.map((e) => e.name), ["lodash"]);
  assert.equal(resolveDependencyTrust("left-pad", v.entries).status, "unknown", "even the genuine approval is ignored");
  assert.equal(resolveDependencyTrust("evil-pkg", v.entries).status, "unknown");
  assert.equal(resolveDependencyTrust("lodash", v.entries).status, "denied");
  const clean = verifyEntries([signed({ name: "left-pad" })], KEY);
  assert.equal(clean.failedClosed, false);
  assert.equal(resolveDependencyTrust("left-pad", clean.entries).status, "trusted");
});
check("no usable key = seed only; malformed rows fail closed", () => {
  assert.equal(usableSigningKey(undefined), false);
  assert.equal(usableSigningKey("short"), false);
  const noKey = verifyEntries([signed({ name: "chart.js" })], undefined);
  assert.equal(noKey.keyMissing, true);
  assert.equal(noKey.entries.length, 0);
  assert.equal(verifyEntries([signed({ name: "chart.js" }), { name: 5 }], KEY).failedClosed, true);
  assert.equal(verifyEntries("not a list", KEY).entries.length, 0);
});

// ── 4. Auto-accept ─────────────────────────────────────────────────────────
console.log("4. auto-accept");
const established: PackageSignals = {
  name: "some-lib",
  exists: true,
  firstPublished: daysAgo(5 * 365),
  latest: "3.0.0",
  latestPublished: daysAgo(30),
  weeklyDownloads: 5_000_000,
  provenance: true,
  installScripts: false,
  malicious: [],
  openHighOrCritical: [],
  advisoriesChecked: true,
};
check("the metadata bar accepts only when EVERY condition holds", () => {
  assert.deepEqual(autoAcceptDecision(established, NOW), { accept: true, deny: false, autoClass: "metadata", reasons: [] });
  const failing: Array<Partial<PackageSignals>> = [
    { firstPublished: daysAgo(365) },
    { weeklyDownloads: 999_999 },
    { weeklyDownloads: undefined },
    { provenance: false },
    { installScripts: true },
    { deprecated: "use x" },
    { openHighOrCritical: ["GHSA-1"] },
    { advisoriesChecked: false },
    { lookAlike: "react" },
    { exists: false },
  ];
  for (const f of failing) assert.equal(autoAcceptDecision({ ...established, ...f }, NOW).accept, false, JSON.stringify(f));
});
check("@types/* is accepted without the bar — but never young, scripted or a look-alike", () => {
  const types: PackageSignals = { ...established, name: "@types/leaflet", weeklyDownloads: 10, provenance: false };
  assert.equal(autoAcceptDecision(types, NOW).autoClass, "types");
  assert.equal(autoAcceptDecision({ ...types, firstPublished: daysAgo(AUTO_ACCEPT_MIN_AGE_DAYS - 1) }, NOW).accept, false);
  assert.equal(autoAcceptDecision({ ...types, installScripts: true }, NOW).accept, false);
  assert.equal(autoAcceptDecision({ ...types, lookAlike: "@types/react" }, NOW).accept, false);
});
check("anything OSV.dev ever marked malicious is denied, whatever else it has", () => {
  const d = autoAcceptDecision({ ...established, malicious: ["MAL-2025-1"] }, NOW);
  assert.equal(d.deny, true);
  assert.equal(d.accept, false);
});

// ── 5. Look-alikes, lockfiles, CDN ─────────────────────────────────────────
console.log("5. look-alikes, lockfiles, CDN imports");
check("look-alikes of trusted names are flagged; real names are not", () => {
  const trusted = trustedNames([entry({ name: "left-pad" })]);
  for (const [name, like] of [["reacct", "react"], ["chart-js", "chart.js"], ["chartjs", "chart.js"], ["lodashes", "lodash-es"], ["@evil/react", "react"], ["zustand2", "zustand"], ["left-pda", "left-pad"]]) {
    assert.equal(lookAlikeOf(name, trusted), like, name);
  }
  for (const name of ["react", "papaparse", "openlayers", "@tanstack/react-query"]) assert.equal(lookAlikeOf(name, trusted), undefined, name);
});
const PACKAGE_LOCK = JSON.stringify({
  lockfileVersion: 3,
  packages: {
    "": { name: "demo" },
    "node_modules/react": { version: "19.0.0", resolved: "https://registry.npmjs.org/react/-/react-19.0.0.tgz" },
    "node_modules/esbuild": { version: "0.25.0", resolved: "https://registry.npmjs.org/esbuild/-/esbuild-0.25.0.tgz", hasInstallScript: true },
    "node_modules/a/node_modules/@scope/b": { version: "1.0.0", resolved: "https://registry.npmjs.org/@scope/b/-/b-1.0.0.tgz" },
    "node_modules/gitdep": { version: "1.0.0", resolved: "git+ssh://git@github.com/x/gitdep.git#abc" },
    "node_modules/linked": { resolved: "../linked", link: true },
    "node_modules/linked-versioned": { version: "1.0.0", link: true },
    "node_modules/bundled": { version: "1.0.0", inBundle: true },
  },
});
const PNPM_LOCK = [
  "lockfileVersion: '9.0'",
  "",
  "importers:",
  "  .:",
  "    dependencies:",
  "      react:",
  "        specifier: ^19.0.0",
  "        version: 19.0.0",
  "",
  "packages:",
  "",
  "  react@19.0.0:",
  "    resolution: {integrity: sha512-abc}",
  "",
  "  '@radix-ui/react-dialog@1.1.0':",
  "    resolution: {integrity: sha512-def}",
  "",
  "  /legacy@2.0.0(react@19.0.0):",
  "    resolution: {integrity: sha512-ghi}",
  "    requiresBuild: true",
  "",
  "  tarred@1.0.0:",
  "    resolution: {tarball: https://example.com/tarred-1.0.0.tgz}",
  "",
  "  gitpkg@https://codeload.github.com/x/gitpkg/tar.gz/abc:",
  "    resolution: {tarball: https://codeload.github.com/x/gitpkg/tar.gz/abc}",
  "",
  "snapshots:",
  "",
  "  react@19.0.0: {}",
].join("\n");
check("package-lock.json (v2+) is read as text: registry, links, git, nesting, install scripts", () => {
  const parsed = parseLockfile("package-lock.json", PACKAGE_LOCK);
  const by = (n: string) => parsed.packages.find((p) => p.name === n);
  assert.equal(by("react")?.registry, true);
  assert.equal(by("@scope/b")?.version, "1.0.0");
  assert.equal(by("esbuild")?.installScript, true);
  assert.equal(by("gitdep")?.registry, false);
  assert.equal(by("linked")?.registry, false);
  assert.equal(by("linked-versioned")?.registry, false, "a link is never a registry release, version or not");
  assert.equal(by("bundled"), undefined, "bundled deps ship inside their parent");
  assert.ok(parseLockfile("package-lock.json", JSON.stringify({ lockfileVersion: 1, dependencies: {} })).error);
  assert.ok(parseLockfile("package-lock.json", "{nope").error);
});
check("pnpm-lock.yaml is read as text: quoted scoped keys, peer suffixes, tarball and git resolutions", () => {
  const parsed = parseLockfile("pnpm-lock.yaml", PNPM_LOCK);
  const by = (n: string) => parsed.packages.find((p) => p.name === n);
  assert.equal(parsed.packages.length, 5, "only the packages: section, not snapshots:");
  assert.equal(by("react")?.registry, true);
  assert.equal(by("@radix-ui/react-dialog")?.version, "1.1.0");
  assert.equal(by("legacy")?.version, "2.0.0");
  assert.equal(by("legacy")?.installScript, true);
  assert.equal(by("tarred")?.registry, false);
  assert.equal(by("gitpkg")?.registry, false);
  assert.ok(parseLockfile("yarn.lock", "").error);
});
check("CDN URLs map to name@version; GitHub paths aren't packages", () => {
  const refs = findCdnRefs(
    [
      '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>',
      '<script src="https://cdn.jsdelivr.net/npm/@floating-ui/dom@1.6.0"></script>',
      'import x from "https://esm.sh/v135/canvas-confetti@1.9.3?bundle";',
      'import y from "https://esm.sh/*react-dom@19.0.0/client";',
      '<script src="https://unpkg.com/htmx.org@2"></script>',
      '<script src="https://unpkg.com/alpinejs"></script>',
      '<link href="https://cdnjs.cloudflare.com/ajax/libs/Swiper/11.0.5/swiper-bundle.min.css">',
      '<script src="https://cdn.jsdelivr.net/gh/user/repo@main/x.js"></script>',
    ].join("\n"),
  );
  const by = (n: string) => refs.find((r) => r.name === n);
  assert.deepEqual([by("chart.js")?.version, by("chart.js")?.exact], ["4.4.0", true]);
  assert.equal(by("@floating-ui/dom")?.version, "1.6.0");
  assert.equal(by("canvas-confetti")?.version, "1.9.3");
  assert.equal(by("react-dom")?.version, "19.0.0");
  assert.equal(by("htmx.org")?.exact, false);
  assert.equal(by("alpinejs")?.version, undefined);
  assert.equal(by("swiper")?.version, "11.0.5");
  assert.equal(refs.find((r) => r.url.includes("/gh/"))?.registry, false);
});

// ── 6. The publish check ───────────────────────────────────────────────────
console.log("6. the publish check");
const old = daysAgo(30);
function times(entries: Array<[string, string | null]>) {
  return new Map(entries);
}
check("untrusted, denied and non-registry direct dependencies block, with the request hint", () => {
  const issues = checkDemoDependencies({
    packageJson: JSON.stringify({ dependencies: { react: "^19", "left-pad": "^1", lodash: "^4", gh: "github:a/b" }, devDependencies: { vite: "^6" } }),
    toolchain: false,
    entries: [entry({ name: "lodash", kind: "deny", reason: "use lodash-es" })],
    publishTimes: times([]),
    files: [],
    now: NOW,
  });
  const codes = (name: string) => issues.filter((i) => i.name === name).map((i) => i.code);
  assert.deepEqual(codes("left-pad"), ["dependency-untrusted"]);
  assert.ok(issues.find((i) => i.name === "left-pad")!.message.includes("garden_dependency_request"));
  assert.deepEqual(codes("lodash"), ["dependency-denied"]);
  assert.ok(issues.find((i) => i.name === "lodash")!.message.includes("use lodash-es"));
  assert.deepEqual(codes("gh"), ["not-registry"]);
  assert.deepEqual(codes("react"), []);
  assert.ok(issues.every((i) => i.severity === "block"));
});
check("a toolchain demo needs a lockfile; an unsupported one is named", () => {
  const base = { packageJson: JSON.stringify({ dependencies: { react: "^19" } }), toolchain: true, entries: [], publishTimes: times([]), files: [], now: NOW };
  assert.ok(checkDemoDependencies(base).some((i) => i.code === "needs-lockfile" && i.severity === "block"));
  assert.ok(checkDemoDependencies({ ...base, unsupportedLockfile: "yarn.lock" }).some((i) => i.code === "lockfile-unsupported"));
  assert.ok(!checkDemoDependencies({ ...base, toolchain: false }).some((i) => i.code === "needs-lockfile"), "build-free demos install nothing");
});
check(`locked versions younger than ${RELEASE_AGE_DAYS} days — or of unknown age — block`, () => {
  const run = (t: Array<[string, string | null]>) =>
    checkDemoDependencies({ toolchain: true, lockfile: { name: "pnpm-lock.yaml", text: "lockfileVersion: '9.0'\n\npackages:\n\n  react@19.0.0:\n    resolution: {integrity: sha512-x}\n" }, entries: [], publishTimes: times(t), files: [], now: NOW });
  assert.deepEqual(run([["react@19.0.0", old]]), []);
  assert.deepEqual(run([["react@19.0.0", daysAgo(RELEASE_AGE_DAYS - 0.5)]]).map((i) => i.code), ["too-young"]);
  assert.deepEqual(run([["react@19.0.0", daysAgo(RELEASE_AGE_DAYS + 0.01)]]), [], "just over the age passes");
  assert.deepEqual(run([["react@19.0.0", null]]).map((i) => i.code), ["release-age-unknown"]);
  assert.deepEqual(run([["react@19.0.0", "garbage"]]).map((i) => i.code), ["too-young"], "an unreadable date never passes");
  assert.deepEqual(versionsToCheck({ lockfile: { name: "package-lock.json", text: PACKAGE_LOCK }, files: [] }).map((v) => v.name).sort(), ["@scope/b", "esbuild", "react"]);
});
check("non-registry locked packages, denied transitives and unapproved install scripts block", () => {
  const all = times([["react@19.0.0", old], ["esbuild@0.25.0", old], ["@scope/b@1.0.0", old], ["crossenv@1.0.0", old]]);
  const lock = JSON.parse(PACKAGE_LOCK);
  lock.packages["node_modules/crossenv"] = { version: "1.0.0", resolved: "https://registry.npmjs.org/crossenv/-/crossenv-1.0.0.tgz" };
  lock.packages["node_modules/react"].hasInstallScript = true;
  const issues = checkDemoDependencies({ toolchain: true, lockfile: { name: "package-lock.json", text: JSON.stringify(lock) }, entries: [], publishTimes: all, files: [], now: NOW });
  const codes = issues.map((i) => `${i.name}:${i.code}`).sort();
  assert.deepEqual(codes, ["crossenv:dependency-denied", "gitdep:not-registry", "linked-versioned:not-registry", "linked:not-registry", "react:install-script"]);
});
check("CDN imports follow the list: untrusted blocks, unpinned warns, young blocks", () => {
  const files = [
    { path: "index.html", text: '<script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0"></script><script src="https://unpkg.com/left-pad@1.3.0"></script><script src="https://unpkg.com/alpinejs"></script><script src="https://cdn.jsdelivr.net/gh/u/r/x.js"></script>' },
  ];
  const issues = checkDemoDependencies({ toolchain: false, entries: [], publishTimes: times([["chart.js@4.4.0", daysAgo(1)]]), files, now: NOW });
  const codes = issues.map((i) => `${i.name ?? "?"}:${i.code}:${i.severity}`).sort();
  assert.deepEqual(codes, ["?:cdn-not-registry:block", "alpinejs:cdn-unpinned:warn", "chart.js:too-young:block", "left-pad:dependency-untrusted:block"]);
});
check("the status line the AI sees (no polling)", () => {
  assert.equal(dependencyStatusLine([]), "");
  assert.equal(
    dependencyStatusLine([{ name: "chart.js", status: "approved" }, { name: "lodash", status: "denied", decisionReason: "use lodash-es" }, { name: "x", status: "pending" }]),
    "Dependency requests: chart.js approved · lodash denied (use lodash-es) · x pending",
  );
});

// ── 7. pnpm settings ───────────────────────────────────────────────────────
console.log("7. the managed pnpm-workspace.yaml block");
check("the block carries pnpm 11's supply-chain settings", () => {
  const block = managedPnpmBlock(["esbuild", "@acme/native"]);
  for (const line of [`minimumReleaseAge: ${RELEASE_AGE_DAYS * 24 * 60}`, "minimumReleaseAgeStrict: true", "trustPolicy: no-downgrade", "blockExoticSubdeps: true", "strictDepBuilds: true", "allowBuilds:", "  esbuild: true", "  '@acme/native': true"]) {
    assert.ok(block.split("\n").includes(line), line);
  }
  assert.ok(managedPnpmBlock([]).includes("allowBuilds: {}"));
});
check("applying is idempotent, keeps the demo's own settings and drops rival copies of managed keys", () => {
  const own = ["packages:", "  - .", "minimumReleaseAge: 0", "dangerouslyAllowAllBuilds: true", "onlyBuiltDependencies:", "  - evil", "minimumReleaseAgeExclude:", "- react", "catalog:", "  react: ^19"].join("\n");
  const once = applyManagedPnpmBlock(own, ["esbuild"]);
  assert.equal(applyManagedPnpmBlock(once, ["esbuild"]), once);
  const lines = once.split("\n");
  for (const gone of ["minimumReleaseAge: 0", "dangerouslyAllowAllBuilds: true", "onlyBuiltDependencies:", "  - evil", "minimumReleaseAgeExclude:", "- react"]) {
    assert.ok(!lines.includes(gone), gone);
  }
  assert.equal(once.split("\n").filter((l) => /^minimumReleaseAge:/.test(l)).length, 1);
  assert.ok(once.includes("packages:\n  - .") && once.includes("catalog:\n  react: ^19"), "the demo's own keys stay");
  const rewritten = applyManagedPnpmBlock(once, ["esbuild", "sharp"]);
  assert.ok(rewritten.includes("  sharp: true") && rewritten.split("garden-managed dependency rules").length === 2, "one block, rewritten in place");
  assert.ok(applyManagedPnpmBlock(undefined, []).startsWith("# >>> garden-managed"));
});

// ── 8. Source ──────────────────────────────────────────────────────────────
console.log("8. source");
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".") || name === "generated") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}
const SOURCES = ["app", "lib", "extensions", "components", "server"].flatMap((d) => walk(d));
const DEPS_SERVER = "extensions/live-demos/server/deps.ts";
const ADMIN_ROUTE = "app/api/live-demos/dependencies/route.ts";
const deps = read(DEPS_SERVER);
check("ONE writer: only server/deps.ts names the list's storage key; only the admin route calls the writer", () => {
  const keyUsers = SOURCES.filter((f) => read(f).includes("liveDemos.deps.list"));
  assert.deepEqual(keyUsers, [DEPS_SERVER]);
  const callers = SOURCES.filter((f) => /writeTrustList\(/.test(read(f)));
  assert.deepEqual(callers.sort(), [ADMIN_ROUTE, DEPS_SERVER].sort());
  assert.equal((deps.match(/tx\.platformSetting\.update\(\{ where: \{ key: LIST_KEY \}/g) ?? []).length, 1, "one write of the list");
  assert.ok(!/liveDemos\.deps/.test(read("lib/domain/platform-settings/registry.ts")), "not a registry switch: the generic admin PATCH can't write it");
});
check("no MCP tool, chat tool or gateway path can approve", () => {
  const forbidden = SOURCES.filter((f) => /^lib\/domain\/(mcp|ai)\//.test(f) || /extensions\/live-demos\/server\/(gateway|hooks|outbound|records|env-routes|routes|ai-files)\.ts$/.test(f));
  for (const f of forbidden) assert.ok(!/writeTrustList|op: "approve"|"auto-accept"/.test(read(f)), f);
  const route = read(ADMIN_ROUTE);
  assert.ok(/requireRole\("owner"\)/.test(route));
  assert.ok(/OWNER_OPS[^=]*= \["approve", "deny", "revoke", "undo-deny"\]/.test(route), "the route offers owner ops only");
  assert.ok(/kind: "owner", userId: session\.user\.id, sessionId: session\.sessionId/.test(route));
});
check("the writer re-checks its own authority: owner role + fresh sign-in; auto ops re-derived from metadata it fetches", () => {
  const writer = deps.slice(deps.indexOf("export async function writeTrustList"), deps.indexOf("// ── Requests"));
  assert.ok(/user\?\.role !== "owner"/.test(writer));
  assert.ok(/sessionIsFresh\(actor\.sessionId, actor\.userId\)/.test(writer));
  assert.ok(/actor\.kind !== "system"\) return \{ ok: false/.test(writer));
  assert.ok(/const signals = await fetchPackageSignals\(name/.test(writer) && /autoAcceptDecision\(signals/.test(writer));
  assert.ok(/change\.op === "auto-accept" && !decision\.accept\) return/.test(writer) && /change\.op === "auto-deny" && !decision\.deny\) return/.test(writer));
  assert.ok(/stored\.entries\.filter\(\(e\) => entrySignatureValid\(e, key\)\)/.test(writer), "never re-signs an entry that didn't verify");
  assert.ok(/FOR UPDATE/.test(writer), "row-locked read-modify-write");
  const fresh = /FRESH_SIGN_IN_MS = (\d+) \* 60 \* 1000/.exec(deps);
  assert.ok(fresh && Number(fresh[1]) <= 60, "a fresh sign-in is at most an hour old");
  assert.ok(/return Date\.now\(\) - row\.createdAt\.getTime\(\) <= FRESH_SIGN_IN_MS;/.test(deps), "freshness is Session.createdAt (renewals move only expiresAt)");
});
check("enforcement reads only the VERIFIED list", () => {
  assert.ok(/verifyEntries\(stored\.entries, signingKey\(\)\)/.test(deps));
  for (const fn of ["dependencyPreflight", "commandDependencyRefusal", "managedPnpmWorkspace", "requestDependency"]) {
    const body = deps.slice(deps.indexOf(`export async function ${fn}`));
    assert.ok(/await loadTrustList\(\)/.test(body.slice(0, 2500)), fn);
  }
});
check("DG never installs, imports or runs a demo package (D40)", () => {
  for (const f of [DEPS_SERVER, "extensions/live-demos/lib/deps.ts", "extensions/live-demos/lib/deps-signing.ts"]) {
    const text = read(f);
    assert.ok(!/\bimport\(|\brequire\(|child_process|execSync|spawn\(|npm install|pnpm install/.test(text), f);
  }
});
check("cloud workspaces start deny-by-default with only the npm registry", () => {
  assert.deepEqual(WORKSPACE_NETWORK_POLICY, { mode: "custom", allowedDomains: ["registry.npmjs.org"] });
  const ws = read("extensions/live-demos/server/workspace.ts");
  assert.equal((ws.match(/networkPolicy: WORKSPACE_NETWORK_POLICY/g) ?? []).length, 2, "the base and every new demo sandbox");
  assert.ok(/started = await resumeSandbox\(credentials, name\);\s*\/\/[^\n]*\n[^\n]*\n\s*await updateSandboxNetworkPolicy\(credentials, name, WORKSPACE_NETWORK_POLICY\)/.test(ws), "a resumed sandbox gets it before anything runs");
  assert.ok(!/allow-all/.test(ws));
  const api = read("extensions/live-demos/server/vercel-sandbox-api.ts");
  assert.ok(/networkPolicy: params\.networkPolicy/.test(api.slice(api.indexOf("export async function createSandbox"), api.indexOf("export async function resumeSandbox"))));
  assert.ok(/networkPolicy: params\.networkPolicy/.test(api.slice(api.indexOf("export async function forkSandbox"), api.indexOf("export async function updateSandboxNetworkPolicy"))));
});
check("the check before each cloud command runs before any VM time; the pnpm block is written first", () => {
  const ws = read("extensions/live-demos/server/workspace.ts");
  const run = ws.slice(ws.indexOf("export async function runInWorkspace"));
  const refusal = run.indexOf("commandDependencyRefusal(demo, source)");
  assert.ok(refusal > 0 && refusal < run.indexOf("await ensureSession(demo, userId)"));
  assert.ok(run.indexOf("managedPnpmWorkspace(demo, source)") < run.indexOf("await ensureSession(demo, userId)"));
});
check("both publish paths run the dependency check before deciding", () => {
  const svc = read("extensions/live-demos/server/service.ts");
  const garden = svc.slice(svc.indexOf("export async function publishDemo"), svc.indexOf("async function actionsForRelease"));
  const build = svc.slice(svc.indexOf("export async function commitBuildRelease"));
  for (const [label, body, toolchain] of [["garden", garden, "false"], ["build", build, "true"]] as const) {
    const at = body.indexOf("await dependencyPreflight(demo,");
    assert.ok(at > 0 && at < body.indexOf("if (preflight.blocked)"), label);
    assert.ok(body.includes(`toolchain: ${toolchain}`), `${label}: toolchain ${toolchain}`);
  }
});
check("the MCP tools: asking needs garden:demos; status is read-only; neither approves", () => {
  const server = read("lib/domain/mcp/server.ts");
  const block = (name: string) => server.slice(server.indexOf(`"${name}",`), server.indexOf("server.register", server.indexOf(`"${name}",`)));
  assert.ok(/requireCapability\(s, "garden:demos"/.test(block("garden_dependency_request")));
  assert.ok(/annotations: READ/.test(block("garden_dependency_status")));
  const tools = read("lib/domain/mcp/tools/demos.ts");
  assert.ok(/requestDependency\(/.test(tools) && !/writeTrustList/.test(tools));
  assert.ok(/dependencyStatusFor\(scope\.userId\)/.test(tools) && (tools.match(/guardedDemo\(scope, "garden_demo_/g) ?? []).length >= 12, "every demo result carries the status line");
});

console.log(`\ndemos:deps:check passed (${passed} checks)`);
