/**
 * Smoke test for WHICH workspace opens, and WHOSE tabs it shows, on a load.
 *
 * Two owner reports (2026-10-02), one family of cause:
 *
 *  1. "Leaving and coming back to a session takes the user to the Main
 *     workspace instead of whatever workspace they were last at."
 *     `loadWorkspaces` resolved its candidates with `getWorkspace`, which falls
 *     back to Main when the id is missing — so the middle candidate was always
 *     truthy and the persisted last-workspace below it was dead code.
 *
 *  2. "A Main workspace tab carries over to a new workspace that has been
 *     opened (in split panes too)." `loadWorkspaces` skipped applying the
 *     snapshot whenever ANY tabs were open — never asking whose they were. A
 *     navigation that re-ran it for workspace B while the store still held
 *     Main's tabs left Main's tabs on screen; the debounced persist then
 *     published them into B.
 *
 * Pure client state again: the real stores in Node, a stubbed fetch, and a
 * window shim whose URL is mutable (`syncWorkspaceUrl` and the content store
 * both rewrite it, and `restoreContentWorkspace` reads `?content=` from it).
 *
 * Run: pnpm workspace:cold-load:smoke
 */

import { getHref, memoryStorage, setHref } from "./_workspace-window-shim";
import type { WorkspaceLayoutMode } from "../state/content-store";
import {
  useContentStore,
  clearPendingWorkspaceIntents,
  markLocalOpenIntents,
} from "../state/content-store";
import {
  useWorkspaceStore,
  __resetContentStoreOwnerForTests,
} from "../extensions/workplaces/state/workspace-store";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures += 1;
  console.log(
    `  ${ok ? "✓" : "✖"} ${label}${
      ok ? "" : `\n      got:  ${JSON.stringify(actual)}\n      want: ${JSON.stringify(expected)}`
    }`,
  );
}

const storage = { delete: (k: string) => memoryStorage.removeItem(k), set: (k: string, v: string) => memoryStorage.setItem(k, v) };

type Panes = Record<string, string[]>;
function workspace(id: string, name: string, isMain: boolean, panes: Panes, layoutMode = "single") {
  return {
    id, name, slug: name, isMain, isView: false,
    viewRootContentId: null, viewRoot: null, parentWorkspaceId: null,
    status: "active", expiresAt: null, archivedAt: null,
    layoutMode, activePaneId: "top-left",
    paneState: {
      layoutMode, activePaneId: "top-left",
      activeContentId: Object.values(panes).flat()[0] ?? null,
      paneTabContentIds: Object.fromEntries(
        Object.entries(panes).map(([p, ids]) => [p, { contentIds: ids, activeContentId: ids[0] ?? null }]),
      ),
    },
    settings: {}, createdAt: "", updatedAt: "2026-10-04T10:00:00.000Z",
    contentMeta: {}, membershipContentIds: Object.values(panes).flat(),
  };
}
const MAIN = workspace("main-id", "main", true, { "top-left": ["m1", "m2"] });
const B = workspace("b-id", "B", false, { "top-left": ["b1", "b2"] });
const SPLIT = workspace("s-id", "S", false, { "top-left": ["s1"], "top-right": ["s2"] }, "dual-vertical");
const EMPTY = workspace("e-id", "E", false, {});
const ALL = [MAIN, B, SPLIT, EMPTY];

const calls: string[] = [];
/** The body of every state PATCH, in order: what was actually WRITTEN, not just that a write happened. */
const patchBodies: Array<{ url: string; layoutMode?: string; panes: Record<string, string[]> }> = [];
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  calls.push(`${init?.method ?? "GET"} ${url}`);
  if (url.endsWith("/state") && init?.method === "PATCH" && typeof init.body === "string") {
    const b = JSON.parse(init.body) as { layoutMode?: string; paneTabContentIds?: Record<string, { contentIds: string[] }> };
    patchBodies.push({
      url,
      layoutMode: b.layoutMode,
      panes: Object.fromEntries(Object.entries(b.paneTabContentIds ?? {}).map(([k, v]) => [k, v.contentIds])),
    });
  }
  if (url.endsWith("/api/content/workspaces")) {
    return new Response(JSON.stringify({ success: true, data: ALL }), { status: 200 });
  }
  return new Response(JSON.stringify({ success: true, data: {} }), { status: 200 });
}) as typeof fetch;

/** pane → content ids, empty panes omitted */
function placement() {
  const s = useContentStore.getState();
  return Object.fromEntries(
    Object.entries(s.panes)
      .filter(([, p]) => p.tabIds.length > 0)
      .map(([id, p]) => [id, p.tabIds.map((t) => s.tabs[t]?.contentId)]),
  );
}
const active = () => useWorkspaceStore.getState().activeWorkspaceId;

/** A fresh page: nothing applied, nothing open, nothing remembered but storage. */
function freshPage(url: string, persistedWorkspace: string | null) {
  useContentStore.getState().clearAllWorkspaceTabs();
  clearPendingWorkspaceIntents();
  useWorkspaceStore.setState({ workspaces: [], activeWorkspaceId: null });
  __resetContentStoreOwnerForTests();
  setHref(url);
  if (persistedWorkspace) storage.set("workspace-active-id", persistedWorkspace);
  else storage.delete("workspace-active-id");
}
/** What MainPanelWorkspace's mount effect does with `tabs_*` / `content=` params. */
function urlRestore(panes: Panes, activeContentId: string, layoutMode: WorkspaceLayoutMode = "single") {
  useContentStore.getState().restoreWorkspace({
    activeContentId,
    paneTabContentIds: panes,
    layoutMode,
    activePaneId: "top-left",
  });
  markLocalOpenIntents(Object.values(panes).flat());
}

(async () => {
  console.log("\nwhich workspace opens on a load (owner bug 1)");
  {
    freshPage("http://localhost/content", "b-id");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check("a bare /content returns to the LAST workspace, not Main", active(), "b-id");
    check("…and shows its tabs", placement(), { "top-left": ["b1", "b2"] });

    freshPage("http://localhost/content?workspace=s-id", "b-id");
    await useWorkspaceStore.getState().loadWorkspaces("s-id");
    check("an explicit ?workspace= outranks the remembered one", active(), "s-id");

    freshPage("http://localhost/content?workspace=gone-id", "b-id");
    await useWorkspaceStore.getState().loadWorkspaces("gone-id");
    check("a ?workspace= that no longer exists falls back to the remembered one, not Main", active(), "b-id");

    freshPage("http://localhost/content", null);
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check("with nothing remembered, Main is still the fallback", active(), "main-id");

    freshPage("http://localhost/content", "gone-id");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check("a remembered workspace that no longer exists → Main", active(), "main-id");
  }

  console.log("\nwhose tabs a load shows — cold start (owner bug 2)");
  {
    freshPage("http://localhost/content?tabs_top_left=b1%2Cb2&content=b1", "b-id");
    urlRestore({ "top-left": ["b1", "b2"] }, "b1");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check("URL tabs with no ?workspace= are replaced by the remembered workspace's own", [active(), placement()], ["b-id", { "top-left": ["b1", "b2"] }]);

    freshPage("http://localhost/content?tabs_top_left=b1%2Cb2&content=b1", null);
    urlRestore({ "top-left": ["b1", "b2"] }, "b1");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check(
      "…and when Main is what opens, B's URL tabs do NOT leak into it (they would be published there)",
      [active(), Object.values(placement()).flat().filter((id) => id.startsWith("b"))],
      ["main-id", ["b1"]],
    );
    check("…only the deep-linked selection is carried (the rest of the URL's tabs are dropped)", placement(), { "top-left": ["m1", "m2", "b1"] });

    freshPage("http://localhost/content?workspace=b-id&tabs_top_left=b1%2Cb2%2Cb3&content=b1", "b-id");
    // b3 is open but NOT selected, so nothing but ownership can keep it.
    urlRestore({ "top-left": ["b1", "b2", "b3"] }, "b1");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check("URL tabs that name THIS workspace stand (a local, unpublished open is not stomped)", placement(), { "top-left": ["b1", "b2", "b3"] });

    // Kept URL tabs must be RECORDED as this workspace's. The shell controller
    // lives in MainPanelWorkspace, so leaving /content (Settings) and coming
    // back through a bare `/content` link re-runs loadWorkspaces(null). If the
    // keep-path left the owner unset, that second run took the tabs for a
    // stranger's, re-applied the server snapshot, and dropped b3 — opened
    // locally, not yet published.
    setHref("http://localhost/content");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check(
      "…and a later bare /content remount still treats them as this workspace's",
      [active(), placement()],
      ["b-id", { "top-left": ["b1", "b2", "b3"] }],
    );

    freshPage("http://localhost/content?workspace=gone-id&tabs_top_left=m1%2Cm2&content=m1", "b-id");
    urlRestore({ "top-left": ["m1", "m2"] }, "m1");
    await useWorkspaceStore.getState().loadWorkspaces("gone-id");
    check(
      "URL tabs naming a workspace that did NOT open are replaced — and its selection is not smuggled in as a \"deep link\"",
      [active(), placement()],
      ["b-id", { "top-left": ["b1", "b2"] }],
    );
  }

  console.log("\nwhose tabs a load shows — the store already holds another workspace's (owner bug 2)");
  {
    freshPage("http://localhost/content?workspace=main-id", "main-id");
    await useWorkspaceStore.getState().loadWorkspaces("main-id");
    check("on Main", placement(), { "top-left": ["m1", "m2"] });
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check("loading B while Main's tabs are on screen shows B's, not Main's", [active(), placement()], ["b-id", { "top-left": ["b1", "b2"] }]);
    check("…and Main's selection does not follow into B", useContentStore.getState().selectedContentId, "b1");

    freshPage("http://localhost/content?workspace=s-id", "s-id");
    await useWorkspaceStore.getState().loadWorkspaces("s-id");
    check("a split workspace restores both panes", placement(), { "top-left": ["s1"], "top-right": ["s2"] });
    await useWorkspaceStore.getState().loadWorkspaces("main-id");
    check(
      "loading Main from a split replaces EVERY pane — nothing is left in the right one",
      [useContentStore.getState().layoutMode, placement()],
      ["single", { "top-left": ["m1", "m2"] }],
    );
    await useWorkspaceStore.getState().loadWorkspaces("e-id");
    check("loading an empty workspace leaves no tabs behind", placement(), {});

    freshPage("http://localhost/content?workspace=b-id", "b-id");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    useContentStore.getState().setSelectedContentId("b3", { pin: true });
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check("re-running load for the SAME workspace keeps its local, unpublished tab", placement(), { "top-left": ["b1", "b2", "b3"] });
  }

  console.log("\na deep link to a note survives the snapshot");
  {
    freshPage("http://localhost/content?content=x9&tabs_top_left=x9", "b-id");
    urlRestore({ "top-left": ["x9"] }, "x9");
    calls.length = 0;
    await useWorkspaceStore.getState().loadWorkspaces(null);
    await new Promise((r) => setTimeout(r, 10));
    check(
      "?content=x9 with no workspace opens in the remembered workspace, beside its own tabs",
      [active(), placement()],
      ["b-id", { "top-left": ["b1", "b2", "x9"] }],
    );
    check(
      "…through the workspace-aware open, which writes it into B at once",
      calls.some((c) => c.startsWith("PATCH ") && c.endsWith("/workspaces/b-id/state")),
      true,
    );
    check("…without asking the server for permission", calls.filter((c) => c.includes("/open-intent")), []);
  }

  console.log("\nan ARRANGED link (arrange=1) carries its layout over the saved workspace");
  {
    // What `garden_open` with `alongside` hands out: two items side by side.
    freshPage(
      "http://localhost/content?content=x1&arrange=1&layout=dual-vertical&tabs_top_left=x1&tabs_top_right=x2",
      "b-id",
    );
    urlRestore({ "top-left": ["x1"], "top-right": ["x2"] }, "x1", "dual-vertical");
    calls.length = 0;
    patchBodies.length = 0;
    await useWorkspaceStore.getState().loadWorkspaces(null);
    await new Promise((r) => setTimeout(r, 10));
    check("the link's layout survives the saved workspace's", useContentStore.getState().layoutMode, "dual-vertical");
    check(
      "…each item lands in the pane the link named, beside the saved tabs",
      placement(),
      { "top-left": ["b1", "b2", "x1"], "top-right": ["x2"] },
    );
    check("…the link's own item has focus", useContentStore.getState().selectedContentId, "x1");
    const lastWrite = patchBodies.filter((w) => w.url.endsWith("/workspaces/b-id/state")).pop();
    check(
      "…and the WRITE to B carries the arrangement (layout and the pane each item is in), not just the one opened tab",
      [lastWrite?.layoutMode, lastWrite?.panes["top-right"]],
      ["dual-vertical", ["x2"]],
    );
    check("…without asking the server for permission", calls.filter((c) => c.includes("/open-intent")), []);

    // Stacked: the second item goes in the BOTTOM-left pane, and the layout is dual-horizontal.
    freshPage("http://localhost/content?content=x1&arrange=1&layout=dual-horizontal&tabs_top_left=x1&tabs_bottom_left=x2", "b-id");
    urlRestore({ "top-left": ["x1"], "bottom-left": ["x2"] }, "x1", "dual-horizontal");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check(
      "a stacked link arranges one pane above the other",
      [useContentStore.getState().layoutMode, placement()],
      ["dual-horizontal", { "top-left": ["b1", "b2", "x1"], "bottom-left": ["x2"] }],
    );

    // A layout the tabs don't fill: opening into a pane infers a layout, but nothing
    // opens into the empty one, so only the explicit layout can show it.
    freshPage("http://localhost/content?content=x1&arrange=1&layout=dual-vertical&tabs_top_left=x1", "b-id");
    urlRestore({ "top-left": ["x1"] }, "x1", "dual-vertical");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check(
      "a link that asks for two panes gets both, even when only one has an item",
      [useContentStore.getState().layoutMode, placement()],
      ["dual-vertical", { "top-left": ["b1", "b2", "x1"] }],
    );

    // Three items: a pane each (a quad with one pane left empty).
    freshPage("http://localhost/content?content=x1&arrange=1&layout=quad&tabs_top_left=x1&tabs_top_right=x2&tabs_bottom_left=x3", "b-id");
    urlRestore({ "top-left": ["x1"], "top-right": ["x2"], "bottom-left": ["x3"] }, "x1", "quad");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check(
      "three items get a pane each",
      [useContentStore.getState().layoutMode, placement()],
      ["quad", { "top-left": ["b1", "b2", "x1"], "top-right": ["x2"], "bottom-left": ["x3"] }],
    );

    // Tabs-only arrangement (four items): one pane, every item a tab.
    freshPage("http://localhost/content?content=x1&arrange=1&tabs_top_left=x1%2Cx2%2Cx3%2Cx4", "b-id");
    urlRestore({ "top-left": ["x1", "x2", "x3", "x4"] }, "x1");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check(
      "a tabs-only arranged link opens every item as a tab",
      placement(),
      { "top-left": ["b1", "b2", "x1", "x2", "x3", "x4"] },
    );

    // The same layout WITHOUT the marker is a stale address: still dropped.
    freshPage("http://localhost/content?content=x1&layout=dual-vertical&tabs_top_left=x1&tabs_top_right=x2", "b-id");
    urlRestore({ "top-left": ["x1"], "top-right": ["x2"] }, "x1", "dual-vertical");
    await useWorkspaceStore.getState().loadWorkspaces(null);
    check(
      "the same URL WITHOUT arrange=1 is a stale address: only the selected item is carried",
      [useContentStore.getState().layoutMode, placement()],
      ["single", { "top-left": ["b1", "b2", "x1"] }],
    );

    // A LINK that names a workspace: the marker is what tells it from a restore.
    // (These two used to pin the opposite, "the marker beside ?workspace= is the
    // app's own address". The app never writes the marker, so beside a workspace it
    // can only mean a link that NAMES where it opens; without the marker the same
    // address is still a restore, pinned just below.)
    freshPage("http://localhost/content?workspace=gone-id&content=x1&arrange=1&layout=dual-vertical&tabs_top_left=x1&tabs_top_right=x2", "b-id");
    urlRestore({ "top-left": ["x1"], "top-right": ["x2"] }, "x1", "dual-vertical");
    await useWorkspaceStore.getState().loadWorkspaces("gone-id");
    check(
      "a link naming a workspace that is gone opens in MAIN, arranged: an open is never refused or misplaced",
      [active(), useContentStore.getState().layoutMode, placement()],
      ["main-id", "dual-vertical", { "top-left": ["m1", "m2", "x1"], "top-right": ["x2"] }],
    );

    freshPage("http://localhost/content?workspace=b-id&content=x1&arrange=1&layout=dual-vertical&tabs_top_left=x1&tabs_top_right=x2", "main-id");
    urlRestore({ "top-left": ["x1"], "top-right": ["x2"] }, "x1", "dual-vertical");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check(
      "a link naming B opens in B (not the remembered Main), arranged, and B's own tabs stay",
      [active(), useContentStore.getState().layoutMode, placement()],
      ["b-id", "dual-vertical", { "top-left": ["b1", "b2", "x1"], "top-right": ["x2"] }],
    );

    freshPage("http://localhost/content?workspace=main&content=x1&arrange=1", "b-id");
    urlRestore({ "top-left": ["x1"] }, "x1");
    await useWorkspaceStore.getState().loadWorkspaces("main");
    check(
      "workspace=main means Main, whatever was remembered",
      [active(), placement()],
      ["main-id", { "top-left": ["m1", "m2", "x1"] }],
    );

    // A single item that names its workspace.
    freshPage("http://localhost/content?workspace=s-id&content=x1&arrange=1", "b-id");
    urlRestore({ "top-left": ["x1"] }, "x1");
    await useWorkspaceStore.getState().loadWorkspaces("s-id");
    check(
      "one item named into S opens in S, beside what S already holds",
      [active(), Object.values(placement()).flat().sort()],
      ["s-id", ["s1", "s2", "x1"]],
    );

    // The item is already one of the workspace's tabs: it still comes to the front.
    freshPage("http://localhost/content?workspace=b-id&content=b2&arrange=1", "b-id");
    urlRestore({ "top-left": ["b2"] }, "b2");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check(
      "a link to an item B already has open selects it (a restore would have left B's own active tab)",
      [useContentStore.getState().selectedContentId, placement()],
      ["b2", { "top-left": ["b1", "b2"] }],
    );

    // The marker is CONSUMED, or every reload would be the link arriving again.
    freshPage("http://localhost/content?workspace=b-id&content=x1&arrange=1", "main-id");
    urlRestore({ "top-left": ["x1"] }, "x1");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check(
      "once applied, the marker is gone from the address (and the workspace stays)",
      [getHref().includes("arrange="), getHref().includes("workspace=b-id")],
      [false, true],
    );

    // …and so a reload of that address is a restore: the person's later closes stand.
    const afterLink = getHref();
    useContentStore.getState().closeContentTabs(["x1"]);
    freshPage(afterLink, "b-id");
    urlRestore({ "top-left": ["b1", "b2"] }, "b1");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check(
      "reloading it does NOT re-apply the link: x1, closed since, stays closed",
      Object.values(placement()).flat().includes("x1"),
      false,
    );

    // A marker still in the address on a LATER load of the same page (it was not
    // consumed, or a second call re-ran loadWorkspaces) is not the link arriving again.
    freshPage("http://localhost/content?workspace=b-id&content=x1&arrange=1", "main-id");
    urlRestore({ "top-left": ["x1"] }, "x1");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    useContentStore.getState().closeContentTabs(["x1"]);
    setHref("http://localhost/content?workspace=b-id&content=b1&arrange=1");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check(
      "a second load with the marker still showing does not re-apply the link (only a COLD start is a link)",
      Object.values(placement()).flat().includes("x1"),
      false,
    );

    // The SAME address without the marker is a restore, whatever it names.
    freshPage("http://localhost/content?workspace=gone-id&content=x1&layout=dual-vertical&tabs_top_left=x1&tabs_top_right=x2", "b-id");
    urlRestore({ "top-left": ["x1"], "top-right": ["x2"] }, "x1", "dual-vertical");
    await useWorkspaceStore.getState().loadWorkspaces("gone-id");
    check(
      "WITHOUT arrange=1, a ?workspace= that did not open is a stranger's address: nothing is carried over (owner bug 2)",
      [useContentStore.getState().layoutMode, placement()],
      ["single", { "top-left": ["b1", "b2"] }],
    );

    freshPage("http://localhost/content?workspace=b-id&content=x1&layout=dual-vertical&tabs_top_left=x1&tabs_top_right=x2", "b-id");
    urlRestore({ "top-left": ["x1"], "top-right": ["x2"] }, "x1", "dual-vertical");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check(
      "WITHOUT arrange=1, ?workspace= beside layout is the app's own address: its tabs stand as local state, exactly as before",
      [useContentStore.getState().layoutMode, placement()],
      ["dual-vertical", { "top-left": ["x1"], "top-right": ["x2"] }],
    );
  }

  console.log("\na ?content= that is one of the workspace's open tabs wins the cold load");
  {
    // The tiebreaker gates on the OPEN-TAB set (blob ∪ membership). It used to
    // gate on claim rows, so in Main (which never held claims) it never fired,
    // and elsewhere a stale claim could elect content that sat in no pane.
    const selected = () => useContentStore.getState().selectedContentId;
    freshPage("http://localhost/content?workspace=b-id&content=b2", "b-id");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check("…b2 is selected over B's stored active tab", [active(), selected()], ["b-id", "b2"]);

    freshPage("http://localhost/content?workspace=main-id&content=m2", "main-id");
    await useWorkspaceStore.getState().loadWorkspaces("main-id");
    check("…and it works in Main too", [active(), selected()], ["main-id", "m2"]);

    freshPage("http://localhost/content?workspace=b-id&content=zz", "b-id");
    await useWorkspaceStore.getState().loadWorkspaces("b-id");
    check(
      "a ?content= that is not an open tab is never elected (no tab that sits in no pane)",
      [selected(), placement()],
      ["b1", { "top-left": ["b1", "b2"] }],
    );
  }

  console.log("\na persist re-run never writes another workspace's tabs (self-inflicted by the write coalescing)");
  {
    freshPage("http://localhost/content?workspace=main-id", "main-id");
    await useWorkspaceStore.getState().loadWorkspaces("main-id");
    const patches: Array<{ url: string; panes: string[] }> = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const inner = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/state") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { paneTabContentIds: Record<string, { contentIds: string[] }> };
        patches.push({ url, panes: Object.values(body.paneTabContentIds).flatMap((p) => p.contentIds) });
        await held;
        return new Response(JSON.stringify({ success: true, data: { ...MAIN, updatedAt: "2026-10-04T10:00:01.000Z" } }), { status: 200 });
      }
      return inner(input, init);
    }) as typeof fetch;

    // A write for Main is on the wire; a second persist call marks it dirty…
    useContentStore.getState().setSelectedContentId("m3", { pin: true });
    const first = useWorkspaceStore.getState().persistActiveWorkspace();
    const second = useWorkspaceStore.getState().persistActiveWorkspace();
    // …then the user switches to B before the first lands.
    await useWorkspaceStore.getState().activateWorkspace("b-id");
    release();
    await Promise.all([first, second]);
    globalThis.fetch = inner;

    const toMain = patches.filter((p) => p.url.includes("/main-id/"));
    check(
      "no write to Main carries B's tabs",
      toMain.some((p) => p.panes.some((id) => id.startsWith("b"))),
      false,
    );
  }

  console.log(`\nworkspace-cold-load smoke: ${failures === 0 ? "PASS" : `FAIL (${failures})`}`);
  process.exit(failures === 0 ? 0 : 1);
})();
