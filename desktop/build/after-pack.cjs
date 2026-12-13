/**
 * electron-builder afterPack: embed the File Provider extension and its helper
 * (DESKTOP-APP-PLAN D6–D8; FILE-PROVIDER-PLAN), BEFORE electron-builder signs
 * the app, because the app's signature seals everything inside it.
 *
 *   DG_FP_PRODUCTS=<xcodebuild products dir for a RELEASE build> npm run package
 *
 * From the File Provider host app (GardenSpike.app) it takes:
 *   - Contents/PlugIns/GardenProvider.appex           → same place in our app
 *   - Contents/MacOS/GardenSpike                      → Contents/MacOS/garden-fp
 *   - Contents/Library/LaunchAgents/is.thinketh.garden.poller.plist
 *                                                     → same place, repointed at garden-fp
 *
 * and signs the two code pieces with THEIR entitlements: the extension stays
 * sandboxed (its own entitlements, read back from its signature); garden-fp is
 * NOT sandboxed (build/garden-fp.entitlements.plist). electron-builder skips both
 * (`mac.signIgnore`) and then signs the app around them.
 *
 * Building WITHOUT Finder integration must be asked for: DG_FP=off. A missing
 * DG_FP_PRODUCTS used to log one line and carry on, and installing that build over
 * the real one made My Garden disappear with no error. Sign-in still works in such
 * a build, and auth-handoff skips the helper step.
 *
 * Usually run through `pnpm desktop:rebuild` (desktop/scripts/rebuild.mjs), which
 * builds the Release products and sets DG_FP_PRODUCTS itself.
 */

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const HOST_APP = process.env.DG_FP_HOST_APP || "GardenSpike.app";
const HOST_EXECUTABLE = process.env.DG_FP_HOST_EXECUTABLE || "GardenSpike";
const APPEX = "GardenProvider.appex";
const AGENT = "is.thinketh.garden.poller.plist";
const HELPER = "garden-fp";

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== "darwin") return;

  const products = process.env.DG_FP_PRODUCTS;
  if (!products) {
    if (process.env.DG_FP === "off") {
      console.log("  • File Provider: DG_FP=off, building without Finder integration");
      return;
    }
    throw new Error(
      "DG_FP_PRODUCTS is not set, so this build would have no Finder integration. " +
        "Use `pnpm desktop:rebuild` from the repo root, set DG_FP_PRODUCTS to a Release " +
        "products dir, or set DG_FP=off to build without Finder on purpose.",
    );
  }

  const host = path.join(products, HOST_APP);
  const sources = {
    executable: path.join(host, "Contents/MacOS", HOST_EXECUTABLE),
    appex: path.join(host, "Contents/PlugIns", APPEX),
    agent: path.join(host, "Contents/Library/LaunchAgents", AGENT),
  };
  for (const source of Object.values(sources)) {
    if (!fs.existsSync(source)) throw new Error(`File Provider product missing: ${source}`);
  }
  // A Debug build splits the executable into a stub + <name>.debug.dylib, so the
  // stub alone (our garden-fp) would crash on launch looking for the dylib.
  if (fs.readdirSync(path.dirname(sources.executable)).some((f) => f.endsWith(".debug.dylib"))) {
    throw new Error(
      `${products} is a Debug build (has *.debug.dylib). Build the File Provider ` +
        "project with -configuration Release (or ENABLE_DEBUG_DYLIB=NO).",
    );
  }

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const helper = path.join(appPath, "Contents/MacOS", HELPER);
  const appex = path.join(appPath, "Contents/PlugIns", APPEX);
  const agentDir = path.join(appPath, "Contents/Library/LaunchAgents");

  fs.copyFileSync(sources.executable, helper);
  fs.chmodSync(helper, 0o755);

  fs.mkdirSync(path.dirname(appex), { recursive: true });
  fs.rmSync(appex, { recursive: true, force: true });
  execFileSync("ditto", [sources.appex, appex]);

  fs.mkdirSync(agentDir, { recursive: true });
  const agent = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", sources.agent]).toString());
  agent.BundleProgram = `Contents/MacOS/${HELPER}`;
  if (Array.isArray(agent.ProgramArguments) && agent.ProgramArguments.length > 0) {
    agent.ProgramArguments[0] = HELPER;
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dg-afterpack-"));
  try {
    const agentJson = path.join(scratch, "agent.json");
    fs.writeFileSync(agentJson, JSON.stringify(agent));
    execFileSync("plutil", ["-convert", "xml1", "-o", path.join(agentDir, AGENT), agentJson]);

    // Sign inside-out: nested code first, with its own entitlements.
    const identity = process.env.DG_SIGN_IDENTITY || "Apple Development";
    const appexEntitlements = path.join(scratch, "appex.entitlements.plist");
    fs.writeFileSync(
      appexEntitlements,
      execFileSync("codesign", ["-d", "--entitlements", "-", "--xml", sources.appex]),
    );
    const sign = (target, entitlements, extra = []) =>
      execFileSync("codesign", [
        "--force", "--options", "runtime", "--timestamp=none",
        "--sign", identity, "--entitlements", entitlements, ...extra, target,
      ]);
    sign(appex, appexEntitlements);
    // If NSFileProviderManager rejects calls from the nested helper, the File
    // Provider session's first remedy is signing it as the app itself:
    // DG_FP_HELPER_IDENTIFIER=is.thinketh.garden.
    const helperIdentifier = process.env.DG_FP_HELPER_IDENTIFIER || "is.thinketh.garden.fp";
    sign(helper, path.join(__dirname, "garden-fp.entitlements.plist"), ["--identifier", helperIdentifier]);
    console.log(`  • File Provider: embedded ${APPEX} + ${HELPER} (signed as "${identity}")`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
};
