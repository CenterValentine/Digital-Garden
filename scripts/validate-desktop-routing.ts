/**
 * Desktop window-routing gate: which window a `digitalgarden://open/<id>[/<ws>]`
 * link opens in (owner ask, 2026-12-17).
 *
 * The rule: content for a workspace some window already shows opens THERE, in
 * place; content for a workspace no window shows opens a NEW window on it; Main is
 * the default; two windows on one workspace stay possible, but only by hand.
 *
 * Pins what a compiler can't see:
 *
 *   1. THE DECISION. `routeOpen` over every branch: nothing reported yet → load
 *      into the window we have; a match → in place (the focused one among several);
 *      no match → a new window; `main` matches by `isMain`, not by id; a workbench
 *      is addressed by its own id; a Finder file (no preference) goes wherever the
 *      person already is.
 *   2. THE LINK GRAMMAR. `parseOpenLink` accepts exactly `open/<uuid>[/<ws|main>]`
 *      and refuses everything else, malformed workspaces included (never "Main").
 *   3. NO DRIFT. The desktop package cannot import the web's link builders, so its
 *      copies must equal them: `contentPath` ≡ `workspacePathFor`, and the
 *      reference normalizer agrees with `normalizeWorkspaceRef` on every input.
 *   4. THE SEAMS. `route()` decides through `routeOpen`; a new window is created
 *      unrestored (it must not inherit another window's saved state); the bridge
 *      records the page's workspace and forgets it on every full navigation; the
 *      message crosses all three mirrors (shell types, the web client, the guard);
 *      the page announces on mount and un-announces on unmount.
 *
 * Run: pnpm desktop:routing:check  (DESKTOP_ROUTING_ROOT=<copy> to mutation-test
 * the seam pins; the decision checks always import the checkout under test.)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  contentPath,
  normalizeWorkspaceRef as desktopNormalize,
  parseOpenLink,
  routeOpen,
  type OpenTarget,
  type WindowWorkspace,
} from "../desktop/src/shared/deep-link-routing";
import { normalizeWorkspaceRef as webNormalize, workspacePathFor } from "../lib/domain/content/open-link";

const ROOT = process.env.DESKTOP_ROUTING_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

let failures = 0;
function check(ok: boolean, name: string, detail?: string) {
  if (ok) return console.log(`ok   ${name}`);
  failures++;
  console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}

const ID = "11111111-2222-4333-8444-555555555555";
const WS_A = "aaaaaaaa-0000-4000-8000-000000000001";
const WS_B = "bbbbbbbb-0000-4000-8000-000000000002";
const BENCH = "cccccccc-0000-4000-8000-000000000003";
const win = (windowId: number, workspaceId: string, isMain = false, focused = false): WindowWorkspace => ({
  windowId, workspaceId, isMain, focused,
});
const to = (workspace: string | undefined): OpenTarget => ({ contentId: ID, workspace });

// ── 1. The decision ─────────────────────────────────────────────────────────
check(routeOpen(to("main"), []).kind === "load-existing", "no window has reported → load into the window we have");
check(routeOpen(to(undefined), []).kind === "load-existing", "…also for a Finder file");

const main = win(1, WS_A, true);
const other = win(2, WS_B);
const bench = win(3, BENCH);

const hitMain = routeOpen(to("main"), [other, main]);
check(hitMain.kind === "in-place" && hitMain.windowId === 1, "main matches the window whose workspace IS main");
check(routeOpen(to("main"), [other]).kind === "new-window", "main with no main window → a new window");
check(routeOpen(to(WS_A), [win(1, WS_A, true)]).kind === "in-place", "a workspace is matched by id (even when it is Main)");
check(routeOpen(to("main"), [win(1, "main", false)]).kind === "new-window", "the string 'main' is never matched against an id");
const hitBench = routeOpen(to(BENCH), [main, bench]);
check(hitBench.kind === "in-place" && hitBench.windowId === 3, "a workbench is addressed by its own id");
check(routeOpen(to(BENCH), [main, other]).kind === "new-window", "a workspace no window shows → a new window");
check(routeOpen(to(WS_B.toUpperCase()), [other]).kind === "in-place", "ids compare case-insensitively");

const two = routeOpen(to(WS_B), [win(1, WS_B), win(2, WS_B, false, true), win(3, WS_A, true)]);
check(two.kind === "in-place" && two.windowId === 2, "two windows on one workspace → the focused one");
const twoUnfocused = routeOpen(to(WS_B), [win(1, WS_B), win(2, WS_B)]);
check(twoUnfocused.kind === "in-place" && twoUnfocused.windowId === 1, "…the first when none is focused");

const finder = routeOpen(to(undefined), [other]);
check(finder.kind === "in-place" && finder.windowId === 2, "no preference (a Finder file) → wherever the person already is, never a new window");

// ── 2. The link grammar ─────────────────────────────────────────────────────
const parse = (u: string) => parseOpenLink(u);
check(JSON.stringify(parse(`digitalgarden://open/${ID}`)) === JSON.stringify({ contentId: ID, workspace: "main" }), "no workspace segment → main");
check(parse(`digitalgarden://open/${ID}/`)?.workspace === "main", "an empty workspace segment → main");
check(parse(`digitalgarden://open/${ID}/main`)?.workspace === "main", "…and an explicit main");
check(parse(`digitalgarden://open/${ID}/${WS_A.toUpperCase()}`)?.workspace === WS_A, "a workspace id is lower-cased");
check(parse(`digitalgarden://open/${ID.toUpperCase()}`)?.contentId === ID, "the content id is lower-cased");
check(parse(`digitalgarden://open/${ID}/not-a-workspace`) === null, "a malformed workspace refuses the whole link (never silently Main)");
check(parse(`digitalgarden://open/${ID}/${WS_A}/extra`) === null, "extra path segments are refused");
check(parse(`digitalgarden://open/not-a-uuid`) === null, "a non-UUID content id is refused");
check(parse(`digitalgarden://delete/${ID}`) === null, "other verbs are refused");
check(parse(`https://open/${ID}`) === null && parse(`garden://open/${ID}`) === null, "other schemes are refused");
check(parse("") === null && parse("::::") === null, "garbage is refused, not thrown on");

// ── 3. No drift from the web's builders ─────────────────────────────────────
const refs: unknown[] = [
  "main", "MAIN", " main ", WS_A, WS_A.toUpperCase(), ` ${WS_B} `, "", " ", "x", "main/", "../main",
  `${WS_A}/x`, "00000000-0000-0000-0000-00000000000g", null, undefined, 7, {},
];
for (const ref of refs) {
  const d = desktopNormalize(ref as string);
  const w = webNormalize(ref);
  check(d === w, `normalizeWorkspaceRef agrees with the web on ${JSON.stringify(ref)}`, `desktop=${d} web=${w}`);
}
for (const ref of ["main", WS_A, BENCH]) {
  check(contentPath(ID, ref) === workspacePathFor(ID, ref), `contentPath ≡ workspacePathFor (${ref.slice(0, 8)})`, `${contentPath(ID, ref)} vs ${workspacePathFor(ID, ref)}`);
}
check(contentPath(ID, undefined) === `/content?content=${ID}`, "no workspace (Finder) → the plain, restore-safe /content?content=<id>");
check(/[?&]arrange=1\b/.test(contentPath(ID, "main")), "a workspace link carries the link marker (so it is not mistaken for a restore)");

// ── 4. The seams ────────────────────────────────────────────────────────────
const deepLinks = read("desktop/src/main/deep-links.ts");
const route = /async function route\([\s\S]*?\n\}/.exec(deepLinks)?.[0] ?? "";
check(route.length > 0, "deep-links.ts: found route()");
check(/routeOpen\(target,\s*reportedWindows\(\)\)/.test(route), "route() decides through routeOpen over the windows that reported");
check(/kind === "in-place"/.test(route) && /kind === "new-window"/.test(route), "route() handles in-place and new-window");
check(/createMainWindow\(\{[^}]*url:\s*noteUrl\(contentId,\s*workspace\)[^}]*rememberState:\s*false/.test(route), "a new window loads the link's URL and does NOT restore another window's saved state");
check(/\.\.\.\(workspace \? \{ workspace \} : \{\}\)/.test(route), "an in-place open tells the page which workspace the link named");
check(/loadURL\(noteUrl\(contentId,\s*workspace\)\)/.test(route), "with nothing reported, the link still loads into the existing window");
check(/resolveFile\(request\.path\)[\s\S]{0,80}workspace:\s*undefined/.test(route), "a Finder file states no workspace preference");

const reported = /function reportedWindows\([\s\S]*?\n\}/.exec(deepLinks)?.[0] ?? "";
check(reported.length > 0, "deep-links.ts: found reportedWindows()");
check(/isCaptureWindow\(win\)/.test(reported), "capture windows are never a routing target");
check(/canOpenContentInPlace\(win\.webContents\)/.test(reported), "only windows whose page can open in place are candidates");
check(/activeWorkspaceOf\(win\.webContents\)/.test(reported), "a window counts only once its page has said which workspace it shows");

const bridge = read("desktop/src/main/bridge.ts");
check(/case "web:active-workspace"[\s\S]{0,260}activeWorkspaces\.set\(event\.sender/.test(bridge), "the bridge records the page's workspace");
check(/case "web:active-workspace"[\s\S]{0,260}activeWorkspaces\.delete\(event\.sender/.test(bridge), "…and forgets it when the page stops listening");
check(/did-start-navigation[\s\S]{0,300}activeWorkspaces\.delete\(contents\)/.test(bridge), "a full navigation forgets the workspace (a reload re-announces it)");
check(/export function activeWorkspaceOf/.test(bridge) && /isDestroyed\(\)\s*\?\s*null/.test(bridge), "activeWorkspaceOf is safe on a destroyed window");

const messages = read("desktop/src/shared/messages.ts");
const client = read("lib/native-shell/client.ts");
check(/type:\s*"web:active-workspace"/.test(messages) && /type:\s*"web:active-workspace"/.test(client), "web:active-workspace is in the shell's message types and the web client's");
check(/"native:open-content"; contentId: string; workspace\?: string/.test(messages) && /"native:open-content"; contentId: string; workspace\?: string/.test(client), "native:open-content carries the optional workspace in both");
check(/case "web:active-workspace"[\s\S]{0,400}typeof w\.isMain === "boolean"/.test(messages), "the shell validates the page's message (it is untrusted input)");

const hook = read("lib/features/content/use-native-open-content.ts");
check(/type:\s*"web:active-workspace",\s*\n?\s*workspace:\s*active\s*\?/.test(hook), "the page announces its active workspace");
check(/workspace:\s*null/.test(hook), "…and un-announces it when it stops listening");
check(/useWorkspaceStore\.subscribe\(/.test(hook) && /activeWorkspaceId !== previous\.activeWorkspaceId/.test(hook), "…and again whenever the active workspace changes");
check(/unwatchWorkspace\(\)/.test(hook), "the subscription is released on unmount");

if (failures) {
  console.error(`\ndesktop:routing:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("\ndesktop:routing:check — same workspace opens in place, another workspace opens a new window, Main by default, links never drift from the web's");
