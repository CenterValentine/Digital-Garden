/**
 * What the census visits: routes × interaction states.
 *
 * `route` is the app directory of the page (relative to `app/`). The coverage
 * gate (scripts/validate-census-coverage.ts) requires every page route to be
 * either listed here or in `uncovered.ts` with a reason, so a new page can't
 * ship unmeasured.
 *
 * Adding a state changes the baseline: run `pnpm census:update` and commit.
 */
import type { Page } from "@playwright/test";
import type { ConnectionView } from "@/lib/features/ai-connections/types";
import { EXTENSION_IDS } from "@/lib/extensions/manifests";
import type { CensusSession } from "./shared";

export interface CensusStateDef {
  /** Unique, stable name; the baseline is keyed by it. */
  name: string;
  /** Page directory under app/, for the coverage gate. */
  route: string;
  path: (s: CensusSession) => string;
  /** Visit signed out. */
  anon?: boolean;
  /**
   * The page shows Classic's own swatches on purpose, so another look's audit
   * does not judge it (Classic's baseline still does). Say WHY here: this is a
   * showcase, not a screen a user lives in. Never use it to hide a real screen.
   */
  classicOnly?: string;
  /**
   * Arrive as an in-app navigation (same-origin referrer). Without it a
   * `?content=` URL counts as an opened link and the left pane starts hidden.
   */
  fromApp?: boolean;
  /** Wait for this before measuring. */
  ready?: string;
  /**
   * Something that arrives after the page looks finished (a list after its
   * fetch, a banner after a status request). The capture waits up to 45s for it
   * and FAILS without it, so a slow machine can't record the page a moment early.
   */
  settle?: string;
  /** The page is meant to have no text (the loading wait would otherwise never end). */
  expectEmpty?: boolean;
  /**
   * A loading skeleton (aria-busy) stays on screen for good in this state, so
   * it is measured as it is. Record WHY at the use site; a skeleton that never
   * finishes can be a real bug.
   */
  staysBusy?: string;
  /** Put the page into the state to measure (open a menu, hover…). */
  act?: (page: Page) => Promise<void>;
}

const TREE_ROW = "[data-tree-node-id]";
const EDITOR = ".ProseMirror";
// the Research tab's search box (ResearchView.tsx)
const RESEARCH_SEARCH = 'input[placeholder^="Words"]';
// Two things the IDE paints a beat AFTER the editor / search box, and the census must not record the
// page without them (a light run once measured the note view with no breadcrumb and the Research tab
// with no file-tree header, and failed the freshness check against a baseline that had both):
//  - the breadcrumb under a note's tab (ContentPathBreadcrumb.tsx), once the note's path resolves;
//  - the file tree's header ("root" and the file count), once the tree has loaded.
const NOTE_BREADCRUMB = 'nav[aria-label="File path"] button:has-text("Census Fixture")';
const TREE_COUNT = "text=/^3 files$/";
// the calendar list renders after /api/calendar/sources resolves (CalendarSettingsPage.tsx)
const CALENDAR_LOADED = "text=/^Visible$/";

// ── Scribe ──────────────────────────────────────────────────────────────
// A user with no AI connection only ever sees Scribe's setup card. To measure
// the chat itself, the connections REQUEST is answered with a gateway that
// lists a few catalog models. Nothing is sent to a model: only colors are read.
// Typed as the app's own wire shape: the settings page renders this list too,
// and a missing field (`kind`) crashes it.
const SCRIBE_GATEWAY: ConnectionView = {
  id: "00000000-0000-4000-8000-000000000001",
  kind: "gateway",
  presetId: "vercel-gateway",
  label: "Census gateway",
  baseURL: null,
  adapterKind: "vercel-gateway",
  models: [
    ["google/gemini-2.5-flash", "Gemini 2.5 Flash"],
    ["anthropic/claude-sonnet-4", "Claude Sonnet 4"],
    ["deepseek/deepseek-v4-pro", "DeepSeek V4 Pro"],
    ["anthropic/claude-opus-4", "Claude Opus 4"],
  ].map(([id, name]) => ({ id, name, contextWindow: 1_000_000, capabilities: ["tools", "reasoning"] })),
  isPinned: false,
  pinOrder: null,
  preferRouteVia: null,
  hasKey: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const withScribeGateway = (page: Page) =>
  page.route(
    (url) => url.pathname === "/api/ai/connections",
    (route) => route.fulfill({ json: { success: true, data: { items: [SCRIBE_GATEWAY] } } }),
  );

const openScribe = (page: Page) => page.getByRole("button", { name: "Scribe", exact: true }).click();

/** The sheet on a ready chat: history loaded (composer editable) and the new session listed. */
async function openScribeChat(page: Page) {
  await withScribeGateway(page);
  await openScribe(page);
  const sheet = page.getByRole("dialog", { name: "Scribe" });
  await sheet.getByText("What are you looking for?").waitFor({ timeout: 20_000 });
  await sheet.locator('[role="textbox"][contenteditable="true"]').waitFor({ timeout: 20_000 });
  await sheet.getByText("Untitled session").waitFor({ timeout: 20_000 });
}

const rowNamed = (page: Page, title: string) =>
  page.locator(TREE_ROW).filter({ hasText: title }).first();

const SETTINGS_PAGES = [
  "account",
  "ai",
  "ai/connections",
  "ai/feature-routing",
  "api",
  "appearance",
  "browser-bookmarks",
  "calendar",
  "export",
  "extensions",
  "files",
  "general",
  "links",
  "mcp",
  "preferences",
  "site-pages",
  "sites",
  "storage",
  "templates",
  "trash",
];

export const CENSUS_STATES: CensusStateDef[] = [
  // ── Signed out ──────────────────────────────────────────────────────────
  { name: "sign-in", route: "(auth)/sign-in", path: () => "/sign-in", anon: true, ready: "form" },
  { name: "sign-up", route: "(auth)/sign-up", path: () => "/sign-up", anon: true, ready: "form" },
  { name: "forgot-password", route: "(auth)/forgot-password", path: () => "/forgot-password", anon: true, ready: "form" },
  { name: "reset-password", route: "(auth)/reset-password", path: () => "/reset-password", anon: true },
  {
    name: "design-system",
    route: "design-system",
    path: () => "/design-system",
    anon: true,
    classicOnly: "developer showcase of Classic's own swatches; nothing links to it, and Classic's baseline still guards it",
  },

  // ── The IDE ─────────────────────────────────────────────────────────────
  { name: "ide", route: "(authenticated)/content", path: () => "/content", ready: TREE_ROW },
  { name: "ide-note", route: "(authenticated)/content", path: (s) => `/content?content=${s.noteId}`, ready: EDITOR, settle: NOTE_BREADCRUMB },
  { name: "ide-folder", route: "(authenticated)/content", path: (s) => `/content?content=${s.folderId}`, fromApp: true,
    // The folder view's notes header ("Add notes") mounts after its sidecar loads, a beat after
    // the tree. Waiting only for a tree row let one run capture it and another miss it.
    ready: "text=Add notes" },
  {
    name: "ide-note:tree-hover",
    route: "(authenticated)/content",
    path: (s) => `/content?content=${s.noteId}`,
    fromApp: true,
    ready: EDITOR,
    settle: NOTE_BREADCRUMB,
    act: async (page) => {
      await rowNamed(page, "Second note").hover();
    },
  },
  {
    name: "ide-note:tree-context-menu",
    route: "(authenticated)/content",
    path: (s) => `/content?content=${s.noteId}`,
    fromApp: true,
    ready: EDITOR,
    settle: NOTE_BREADCRUMB,
    act: async (page) => {
      await rowNamed(page, "Second note").click({ button: "right" });
      // ContextMenu.tsx marks its portal with data-context-menu (it has no role="menu" yet).
      await page.locator("[data-context-menu]").first().waitFor({ timeout: 5000 });
    },
  },
  // The custom editor blocks, one of each (census-fixture.ts GALLERY_DOC, in the fixture's "Second note").
  // The "/" menu and the selection toolbar are not states on purpose: both are fixed dark panels that
  // do not change with the look, and typing "/" would edit the note the other states read.
  {
    name: "ide-note:blocks",
    route: "(authenticated)/content",
    path: (s) => `/content?content=${s.secondNoteId}`,
    fromApp: true,
    ready: EDITOR,
    // the last paragraph arrives with the document; a capture before it is a half-loaded note
    settle: "text=Closing paragraph.",
  },
  // The workspace selector (extensions/workplaces): the top-bar chip opens a menu of workspaces, and
  // a row's gear opens the settings dialog. Both are portaled surfaces, so only an open state measures
  // their ground and ink. The census user has one workspace, "Main Workspace".
  {
    name: "ide:workspace-menu",
    route: "(authenticated)/content",
    path: () => "/content",
    fromApp: true,
    ready: TREE_ROW,
    act: async (page) => {
      await page.getByRole("button", { name: /Main Workspace/ }).first().click();
      await page.locator('[role="menu"]').first().waitFor({ timeout: 5000 });
    },
  },
  {
    name: "ide:workspace-settings",
    route: "(authenticated)/content",
    path: () => "/content",
    fromApp: true,
    ready: TREE_ROW,
    act: async (page) => {
      await page.getByRole("button", { name: /Main Workspace/ }).first().click();
      await page.locator('[role="menu"]').first().waitFor({ timeout: 5000 });
      await page.getByRole("button", { name: "Open Main Workspace settings" }).first().click({ force: true });
      await page.getByRole("dialog").first().waitFor({ timeout: 5000 });
    },
  },
  // The Research tab is an extension's VIRTUAL tab (reader:research, no ContentNode): the app writes
  // it into ?content= itself, and the URL-restore effect opens any id that isn't a temp-* placeholder.
  // No network in the sealed census, so these are the search surface before any result exists.
  {
    name: "ide-research",
    route: "(authenticated)/content",
    path: () => "/content?content=reader:research",
    fromApp: true,
    ready: RESEARCH_SEARCH,
    settle: TREE_COUNT,
  },
  {
    name: "ide-research:filters",
    route: "(authenticated)/content",
    path: () => "/content?content=reader:research",
    fromApp: true,
    ready: RESEARCH_SEARCH,
    settle: TREE_COUNT,
    act: async (page) => {
      await page.getByRole("button", { name: "Filters and sources" }).click();
      await page.locator('input[placeholder="from"]').first().waitFor({ timeout: 5000 });
    },
  },
  // The Scribe sheet, over the IDE (it has no route of its own).
  {
    name: "ide:scribe-setup",
    route: "(authenticated)/content",
    path: () => "/content",
    ready: TREE_ROW,
    settle: TREE_COUNT,
    act: async (page) => {
      await openScribe(page);
      const sheet = page.getByRole("dialog", { name: "Scribe" });
      await sheet.getByText("Scribe needs a Vercel AI Gateway connection").waitFor({ timeout: 20_000 });
      await sheet.getByText("No sessions yet.").waitFor({ timeout: 20_000 });
    },
  },
  {
    name: "ide:scribe",
    route: "(authenticated)/content",
    path: () => "/content",
    ready: TREE_ROW,
    settle: TREE_COUNT,
    act: openScribeChat,
  },
  {
    name: "ide:scribe-levels",
    route: "(authenticated)/content",
    path: () => "/content",
    ready: TREE_ROW,
    settle: TREE_COUNT,
    act: async (page) => {
      await openScribeChat(page);
      await page.locator('button[aria-haspopup="listbox"][title*="Click to pick another"]').click();
      await page.getByRole("listbox", { name: "Standard models" }).waitFor({ timeout: 5000 });
    },
  },
  { name: "ide-focus", route: "(authenticated)/content/focus/[id]", path: (s) => `/content/focus/${s.noteId}`, ready: EDITOR,
    staysBusy: "the right-panel loader (RightSidebar.tsx) never resolves on this route; not yet established whether that is the harness or the app" },
  { name: "inbox", route: "(authenticated)/inbox", path: () => "/inbox", // /inbox redirects to /content with the inbox view open (app/(authenticated)/inbox/page.tsx)
    ready: "text=Your notifications open in the main panel" },
  { name: "help-image-generation", route: "(authenticated)/help/image-generation", path: () => "/help/image-generation" },

  // ── Settings ────────────────────────────────────────────────────────────
  { name: "settings", route: "(authenticated)/settings", path: () => "/settings" },
  ...SETTINGS_PAGES.map<CensusStateDef>((p) => ({
    name: `settings/${p}`,
    route: `(authenticated)/settings/${p}`,
    path: () => `/settings/${p}`,
    ...(p === "calendar" ? { settle: CALENDAR_LOADED } : {}),
  })),
  // Scribe's model ladder, which the plain settings/ai state shows empty.
  {
    name: "settings/ai:scribe-models",
    route: "(authenticated)/settings/ai",
    path: () => "/settings/ai",
    act: async (page) => {
      await withScribeGateway(page);
      await page.reload();
      // Only the Scribe section says this; model names also sit in hidden dropdown options above it.
      await page.getByText("These are the models on your").waitFor({ timeout: 30_000 });
    },
  },
  ...EXTENSION_IDS.map<CensusStateDef>((id) => ({
    name: `settings/extensions/${id}`,
    route: "(authenticated)/settings/extensions/[id]",
    path: () => `/settings/extensions/${id}`,
    ...(id === "calendar" ? { settle: CALENDAR_LOADED } : {}),
  })),

  // ── Embedded and companion surfaces (browser extension, desktop, mobile) ──
  { name: "embed-tree", route: "embed/tree", path: () => "/embed/tree" },
  { name: "embed-panel", route: "embed/panel", path: () => "/embed/panel" },
  { name: "embed-blank", route: "embed/blank", path: () => "/embed/blank", expectEmpty: true },
  { name: "embed-content", route: "embed/content/[id]", path: (s) => `/embed/content/${s.noteId}`, ready: EDITOR },
  { name: "overlay-note", route: "extension-overlay/note/[id]", path: (s) => `/extension-overlay/note/${s.noteId}` },
  { name: "mobile", route: "mobile", path: () => "/mobile" },
  { name: "mobile-note", route: "mobile/note/[id]", path: (s) => `/mobile/note/${s.noteId}` },
  { name: "desktop-capture", route: "desktop/capture", path: () => "/desktop/capture" },
  { name: "desktop-link", route: "desktop/link", path: () => "/desktop/link" },
  { name: "desktop-today", route: "desktop/today", path: () => "/desktop/today", ready: EDITOR },
];

/**
 * The states this process measures. `CENSUS_SHARD=<n>/<total>` (1-based) splits
 * the list round-robin by position: a state's light and dark captures stay
 * together, and each shard warms and compiles only its own routes. Unset means
 * every state. The judge merges whichever part files exist, so shards need no
 * coordination, and a state that no shard recorded fails as a capture error.
 */
export function shardedStates(shard: string | undefined = process.env.CENSUS_SHARD): CensusStateDef[] {
  // CENSUS_GREP=<regex> narrows to matching state names (a debugging aid; the
  // judge then reports every other state as missing, so read the parts instead).
  const grep = process.env.CENSUS_GREP;
  const states = grep ? CENSUS_STATES.filter((s) => new RegExp(grep).test(s.name)) : CENSUS_STATES;
  if (!shard) return states;
  const m = /^(\d+)\/(\d+)$/.exec(shard.trim());
  const current = m ? Number(m[1]) : NaN;
  const total = m ? Number(m[2]) : NaN;
  if (!m || current < 1 || current > total) throw new Error(`CENSUS_SHARD must look like 2/4 (got "${shard}")`);
  return states.filter((_, index) => index % total === current - 1);
}
