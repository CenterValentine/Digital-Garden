#!/usr/bin/env node
/**
 * Rebuild the Mac app and install it: one command for what used to be six.
 *
 *   pnpm desktop:rebuild                  (from the repo root)
 *   node desktop/scripts/rebuild.mjs      (from anywhere)
 *
 *   --no-finder    build without the Finder (File Provider) extension; skips Xcode
 *   --no-install   stop after building and checking; leaves /Applications alone
 *   --dmg          also make a DMG
 *   --to <folder>  install somewhere other than /Applications (tests only: Finder
 *                  integration needs /Applications) — implies not opening the app
 *   --no-open      install, but don't open the app afterwards
 *
 * Steps, each skipped when it has nothing to do:
 *   1. xcodegen --use-cache          (regenerates only when project.yml or the file list changed)
 *   2. xcodebuild, Release           (Debug products can't be embedded; xcodebuild is incremental)
 *   3. npm ci                        (only when package-lock.json is newer than node_modules)
 *   4. npm run package | dist        with DG_FP_PRODUCTS set (after-pack.cjs embeds + signs)
 *   5. checks                        signature, bundle ID, embedded extension + helper, the
 *                                    extension's sandbox. A failed check stops here and the
 *                                    installed app is NOT touched.
 *   6. install                       quit the running app, swap the bundle (the old one is kept
 *                                    until the new one is in place), re-register it with
 *                                    LaunchServices, restart the poller, open, print --status.
 *
 * Machines with little memory: both builds are heavy. On the owner's Mac, agents run
 * this under memguard (`~/.claude/hooks/memguard/memguard -- pnpm desktop:rebuild`).
 * Plan: docs/notes-feature/work-tracking/DESKTOP-APP-PLAN.md. Native side:
 * desktop/native/file-provider/README.md.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FP = path.join(DESKTOP, "native/file-provider");
const FP_PROJECT = "GardenFileProviderSpike.xcodeproj";
const FP_PRODUCTS = path.join(FP, "build/Build/Products/Release");
const APP_NAME = "Digital Garden.app";
const BUNDLE_ID = "is.thinketh.garden";
const POLLER_LABEL = "is.thinketh.garden.poller";
const LSREGISTER =
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

// ── arguments ────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const toIndex = args.indexOf("--to");
const opts = {
  finder: !flag("--no-finder"),
  install: !flag("--no-install"),
  dmg: flag("--dmg"),
  target: toIndex >= 0 ? path.resolve(args[toIndex + 1] ?? "") : "/Applications",
};
opts.open = !flag("--no-open") && toIndex < 0;
const known = new Set(["--no-finder", "--no-install", "--dmg", "--no-open", "--to"]);
const unknown = args.filter((a, i) => a.startsWith("--") && !known.has(a) && args[i - 1] !== "--to");
if (unknown.length || (toIndex >= 0 && !args[toIndex + 1])) {
  fail(`unknown or incomplete option: ${unknown.join(" ") || "--to needs a folder"}`);
}

// ── small helpers ────────────────────────────────────────────────────────────

function step(title) {
  console.log(`\n▸ ${title}`);
}
function note(message) {
  console.log(`  ${message}`);
}
function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}
/** Run a command with its output streaming through; stop the rebuild if it fails. */
function run(cmd, cmdArgs, options = {}) {
  const env = { ...process.env, ...options.env };
  // Anything spawned from VS Code inherits this, and it turns Electron tooling into plain Node.
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(cmd, cmdArgs, { cwd: options.cwd ?? DESKTOP, env, stdio: "inherit" });
  if (result.status !== 0) fail(`${cmd} ${cmdArgs.join(" ")} failed (exit ${result.status ?? result.signal})`);
}
/** Run quietly and return stdout, or null if the command fails. */
function read(cmd, cmdArgs) {
  try {
    return execFileSync(cmd, cmdArgs, { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
  } catch {
    return null;
  }
}
function mtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}
function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// ── preflight ────────────────────────────────────────────────────────────────

if (process.platform !== "darwin") fail("the Mac app can only be built on macOS");
for (const tool of opts.finder ? ["xcodegen", "xcodebuild", "npm"] : ["npm"]) {
  if (!read("which", [tool])) {
    fail(`${tool} not found${tool === "xcodegen" ? " (brew install xcodegen), or pass --no-finder" : ""}`);
  }
}
if (!/Apple Development/.test(read("security", ["find-identity", "-v", "-p", "codesigning"]) ?? "")) {
  fail('no "Apple Development" signing identity in the keychain (Xcode → Settings → Accounts)');
}

// ── 1–2. File Provider extension + helper (Swift) ────────────────────────────

if (opts.finder) {
  step("File Provider: xcodegen");
  run("xcodegen", ["generate", "--use-cache"], { cwd: FP });

  step("File Provider: xcodebuild (Release)");
  run(
    "xcodebuild",
    [
      "-project", FP_PROJECT, "-scheme", "GardenSpike", "-configuration", "Release",
      "-derivedDataPath", "build", "-allowProvisioningUpdates", "-quiet", "build",
    ],
    { cwd: FP },
  );
} else {
  step("File Provider: skipped (--no-finder)");
}

// ── 3. npm dependencies ──────────────────────────────────────────────────────

step("npm dependencies");
const installedMarker = path.join(DESKTOP, "node_modules/.package-lock.json");
if (mtime(path.join(DESKTOP, "package-lock.json")) > mtime(installedMarker)) {
  run("npm", ["ci"]);
} else {
  note("up to date");
}

// ── 4. package ───────────────────────────────────────────────────────────────

step(`package (${opts.dmg ? "app + DMG" : "app"})`);
const distDir = path.join(DESKTOP, "dist");
run("npm", ["run", opts.dmg ? "dist" : "package"], {
  env: opts.finder ? { DG_FP_PRODUCTS: FP_PRODUCTS, DG_FP: "" } : { DG_FP_PRODUCTS: "", DG_FP: "off" },
});

// electron-builder writes dist/mac-arm64 (or dist/mac on Intel); take the newest.
const built = fs
  .readdirSync(distDir)
  .filter((d) => d.startsWith("mac") && fs.existsSync(path.join(distDir, d, APP_NAME)))
  .map((d) => path.join(distDir, d, APP_NAME))
  .sort((a, b) => mtime(b) - mtime(a))[0];
if (!built) fail(`no ${APP_NAME} under ${distDir}`);

// ── 5. checks: nothing is installed unless all of these pass ─────────────────

step("checks");
const problems = [];
const check = (ok, label) => {
  note(`${ok ? "✓" : "✗"} ${label}`);
  if (!ok) problems.push(label);
};

check(
  spawnSync("codesign", ["--verify", "--deep", "--strict", built], { stdio: "ignore" }).status === 0,
  "signature verifies (codesign --verify --deep --strict)",
);
const plist = path.join(built, "Contents/Info.plist");
check(read("plutil", ["-extract", "CFBundleIdentifier", "raw", plist]) === BUNDLE_ID, `bundle ID is ${BUNDLE_ID}`);
const version = read("plutil", ["-extract", "CFBundleVersion", "raw", plist]);
check(/^\d{12}$/.test(version ?? ""), `build version is a timestamp (${version})`);

const appex = path.join(built, "Contents/PlugIns/GardenProvider.appex");
const helper = path.join(built, "Contents/MacOS/garden-fp");
if (opts.finder) {
  check(fs.existsSync(appex), "Finder extension embedded (PlugIns/GardenProvider.appex)");
  check(fs.existsSync(helper), "helper embedded (MacOS/garden-fp)");
  // signIgnore in electron-builder.yml keeps the app's signing from replacing these.
  const appexEntitlements = read("codesign", ["-d", "--entitlements", "-", "--xml", appex]) ?? "";
  check(
    /com\.apple\.security\.app-sandbox<\/key>\s*<true\/>/.test(appexEntitlements),
    "Finder extension is still sandboxed",
  );
  const helperEntitlements = read("codesign", ["-d", "--entitlements", "-", "--xml", helper]) ?? "";
  check(
    !/com\.apple\.security\.app-sandbox<\/key>\s*<true\/>/.test(helperEntitlements),
    "helper is not sandboxed",
  );
} else {
  note("– Finder pieces not checked (--no-finder)");
}

if (problems.length) {
  fail(`${problems.length} check(s) failed. The installed app was not touched.\n  Built app: ${built}`);
}

if (!opts.install) {
  console.log(`\n✓ Built and checked: ${built}\n  Not installed (--no-install). Don't open it from dist: run it from /Applications.`);
  process.exit(0);
}

// ── 6. install ───────────────────────────────────────────────────────────────

step(`install → ${opts.target}`);
const installed = path.join(opts.target, APP_NAME);
const executable = path.join(installed, "Contents/MacOS/Digital Garden");

/** PIDs of the installed app's main process. Matched on the full path: a Vivaldi web app
 *  is also called "Digital Garden.app", and the copy in dist/ must not count either. */
function runningPids() {
  const pattern = `^${executable.replace(/[.[\]()*+?^$|\\]/g, "\\$&")}( |$)`;
  const out = read("pgrep", ["-f", pattern]);
  return out ? out.split("\n").filter(Boolean) : [];
}

if (runningPids().length) {
  note("quitting the running app");
  // Ask by path, not bundle ID: telling an app ID that isn't running would launch it.
  spawnSync("osascript", ["-e", `tell application ${JSON.stringify(installed)} to quit`], { stdio: "ignore" });
  const deadline = Date.now() + 20_000;
  while (runningPids().length && Date.now() < deadline) sleep(250);
  if (runningPids().length) {
    fail(`the app didn't quit within 20 s (unsaved work or a dialog?). Quit it, then rerun.\n  Built app: ${built}`);
  }
}

// Keep the old bundle until the new one is in place, so a failed copy puts it back.
fs.mkdirSync(opts.target, { recursive: true });
const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "dg-desktop-previous-"));
const backup = path.join(backupDir, APP_NAME);
const hadPrevious = fs.existsSync(installed);
if (hadPrevious) fs.renameSync(installed, backup);
try {
  execFileSync("ditto", [built, installed]);
} catch (error) {
  fs.rmSync(installed, { recursive: true, force: true });
  if (hadPrevious) fs.renameSync(backup, installed);
  fail(`copying into ${opts.target} failed; the previous app was put back.\n  ${error.message}`);
}
fs.rmSync(backupDir, { recursive: true, force: true });
note(`installed build ${version}`);

if (!opts.open) {
  console.log(`\n✓ Installed at ${installed} (not opened).`);
  process.exit(0);
}

// The newest CFBundleVersion wins the bundle ID; registering now saves waiting for Spotlight.
spawnSync(LSREGISTER, ["-f", installed], { stdio: "ignore" });

// The poller (a login agent inside the bundle) may still be running the old helper
// binary from the bundle that was just moved away. Restart it if it's loaded.
const uid = os.userInfo().uid;
if (spawnSync("launchctl", ["print", `gui/${uid}/${POLLER_LABEL}`], { stdio: "ignore" }).status === 0) {
  spawnSync("launchctl", ["kickstart", "-k", `gui/${uid}/${POLLER_LABEL}`], { stdio: "ignore" });
  note("restarted the background poller");
}

note("opening");
run("open", [installed]);

if (!opts.finder) {
  console.log("\n✓ Installed and opened (without Finder integration).");
  process.exit(0);
}

// On launch the app re-registers My Garden itself (src/main/finder.ts); give it a moment.
sleep(5_000);
const statusText = read(path.join(installed, "Contents/MacOS/garden-fp"), ["--status"]);
let status = null;
try {
  status = statusText ? JSON.parse(statusText) : null;
} catch {
  // fall through: reported below
}
step("Finder status");
if (!status?.ok) {
  note(`garden-fp --status didn't answer cleanly: ${statusText ?? "(no output)"}`);
} else if (!status.configured) {
  note("not linked yet: sign in with your browser from the app (Digital Garden → Sign In with Browser…)");
} else if (status.userEnabled === false) {
  note("My Garden is switched OFF. Turn it on: System Settings → General → Login Items & Extensions");
  note("→ Extensions → File Providers (ⓘ) → Digital Garden.");
} else {
  note(`✓ ${status.displayName ?? "My Garden"}: registered=${status.registered} enabled=${status.userEnabled} poller=${status.poller}`);
}
// `poller=1` only means macOS has the login agent registered. Ask launchd whether it is
// actually alive: it once crashed on every start for weeks while the status said 1.
const agent = read("launchctl", ["print", `gui/${uid}/${POLLER_LABEL}`]);
if (agent && !/^\s*state = running$/m.test(agent)) {
  fail(
    `the app is installed, but its background poller isn't staying up (launchctl print gui/${uid}/${POLLER_LABEL}).\n` +
      "  Finder won't hear about garden changes, and each restart can leave an icon in the Dock.",
  );
}
if (agent) note("✓ background poller is running");
console.log(`\n✓ Done: build ${version} is installed and running.`);
