/**
 * AI drift gates — CI checks for the AI subsystem's parallel tables.
 *
 * Run with: pnpm ai:drift:check
 *
 * The 2026-08-08 prod DeepSeek iteration failure was, at root, silent drift
 * between parallel tables: DeepSeek existed in the connection templates but
 * not in PROVIDER_CATALOG, so no reasoning config — and, after the
 * per-model-ceiling fix, no output budget — could ever apply. The fix had to
 * hand-touch four files each holding a copy of the same fact. These gates
 * make that class of drift a build failure instead of a production incident.
 *
 * Six gates, all failures reported in one run:
 *   1. Model identity tables agree (catalog ↔ templates ↔ types unions ↔
 *      settings enum ↔ legacy MODEL_MAP)
 *   2. Catalog completeness for consumed fields (maxOutput; reasoning floor)
 *   3. Tool inventory ↔ settings-metadata classification (every tool is
 *      user-configurable or harness-internal, never unclassified/stale)
 *   4. Prompt/description tool-name references resolve to real tools
 *   5. Every AdapterKind has a resolveChatModelFromConnection branch
 *   6. Database column types agree (product list ↔ AI-proposable list ↔ the
 *      proposal tools ↔ the create routes)
 *   7. Run-loop tool schemas describe shape; execute judges (no enum / min /
 *      max / refinements in propose_item_iteration, record_*, or the quest
 *      column tool — see iteration-proposal.ts for the rule)
 *   8. Capability tokens agree: every token `effectiveCapabilities` can emit
 *      (catalog ModelCapability members, alias targets, id-inferred flags,
 *      the catalog reasoning posture) is a `CapabilityFlag` the feature
 *      registry declares — so a feature can require what the catalog says
 *
 * Design notes:
 * - Tool definitions are SOURCE-SCANNED, not instantiated: the factory import
 *   graph reaches lib/domain/editor/extensions-server.ts, which is not
 *   tsx-safe (see validate-markdown-block-safety.ts's header for the same
 *   constraint). Scanning also keeps this script free of Prisma/env needs.
 * - TS unions and the legacy MODEL_MAP are likewise literal blocks that can't
 *   be runtime-introspected — same scanning approach
 *   (the validate-collaboration-schema pattern).
 * - Every scan asserts it found what it anchored on, so a refactor that moves
 *   a block fails the gate loudly instead of silently checking nothing.
 * - Binary gates only — no warn tier (warn lists rot).
 */

import { readFileSync } from "node:fs";
import path from "node:path";

import { PROVIDER_CATALOG, getModelMeta } from "../lib/domain/ai/providers/catalog";
import {
  CAPABILITY_ALIASES,
  REASONING_CAPABILITY,
  normalizeCapability,
} from "../lib/domain/ai/features/capabilities";
import { CONNECTION_TEMPLATES } from "../lib/features/ai-connections/templates";
import { ADAPTER_KINDS } from "../lib/features/ai-connections/types";
import {
  ALL_TOOL_IDS,
  HARNESS_INTERNAL_TOOL_IDS,
} from "../lib/domain/ai/tools/metadata";
import {
  CO_BROWSE_OPEN,
  CO_BROWSE_ACT,
  READ_CURRENT_PAGE,
  LIST_TABS,
  CO_BROWSE_OPEN_DESCRIPTION,
  CO_BROWSE_ACT_DESCRIPTION,
  READ_CURRENT_PAGE_DESCRIPTION,
  LIST_TABS_DESCRIPTION,
} from "../lib/domain/ai/tools/co-browse-tools";
import {
  READ_PAGE_HEADLESS_OR_BROWSER,
  READ_PAGE_HEADLESS_OR_BROWSER_DESCRIPTION,
} from "../lib/domain/ai/tools/read-page-in-browser";
import {
  READ_IMAGE_TEXT,
  READ_IMAGE_TEXT_DESCRIPTION,
} from "../lib/domain/ai/tools/read-image-text";
import { VIEW_SCREEN, VIEW_SCREEN_DESCRIPTION } from "../lib/domain/ai/tools/view-screen";
import { VIEW_IMAGE, VIEW_IMAGE_DESCRIPTION } from "../lib/domain/ai/tools/view-image";
import {
  OPEN_TAB_AND_READ,
  OPEN_TAB_AND_READ_DESCRIPTION,
} from "../lib/domain/ai/tools/open-tab-and-read";
import { buildSystemPrompt } from "../lib/domain/ai/system-prompt";
import {
  CORE_TOOL_IDS,
  MODE_TOOL_IDS,
  TOOL_MENU,
} from "../lib/domain/ai/tools/menu";

import {
  AI_PROPOSABLE_COLUMN_TYPES,
  IMPLEMENTED_COLUMN_TYPES,
} from "../lib/domain/data/types";

const ROOT = path.resolve(__dirname, "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const failures: string[] = [];
function fail(gate: string, message: string) {
  failures.push(`[${gate}] ${message}`);
}

// ─────────────────────────────────────────────────────────────────────────
// Gate 1 — model identity tables agree
// ─────────────────────────────────────────────────────────────────────────

// Widened to Set<string>: the catalog's ids are literal unions, but
// everything compared against them (template ids, source-scanned tokens)
// arrives as plain strings.
const catalogProviderIds = new Set<string>(PROVIDER_CATALOG.map((p) => p.id));
const catalogModelsByProvider = new Map<string, Map<string, { contextWindow: number }>>(
  PROVIDER_CATALOG.map((p) => [p.id, new Map(p.models.map((m) => [m.id, m]))]),
);
const allCatalogModelIds = new Set<string>(
  PROVIDER_CATALOG.flatMap((p) => p.models.map((m) => m.id)),
);

for (const template of CONNECTION_TEMPLATES) {
  const isDirectVendor = catalogProviderIds.has(template.id);
  for (const model of template.defaultModels) {
    if (isDirectVendor) {
      // Direct-vendor template models MUST have a catalog entry: the chat
      // route resolves the output ceiling (and reasoning config) through
      // getModelMeta — a miss silently falls back to the provider's own
      // default cap, which is the DeepSeek-incident class.
      const entry = catalogModelsByProvider.get(template.id)?.get(model.id);
      if (!entry) {
        fail(
          "gate1",
          `template "${template.id}" model "${model.id}" has no PROVIDER_CATALOG entry — it gets no output ceiling and no reasoning config`,
        );
        continue;
      }
      if (entry.contextWindow !== model.contextWindow) {
        fail(
          "gate1",
          `contextWindow disagreement for ${template.id}/${model.id}: catalog ${entry.contextWindow} vs template ${model.contextWindow}`,
        );
      }
    } else if (model.id.includes("/")) {
      // Aggregator (gateway/openrouter/…) ids: the route strips everything
      // before the first "/" and looks the bare id up across all providers.
      // A missing bare id is the documented provider-default fallthrough —
      // allowed. But if it RESOLVES, the numbers must agree.
      const bareId = model.id.slice(model.id.indexOf("/") + 1);
      const meta = getModelMeta(bareId);
      if (meta && meta.model.contextWindow !== model.contextWindow) {
        fail(
          "gate1",
          `contextWindow disagreement for ${template.id} "${model.id}": catalog(${meta.provider.id}/${bareId}) ${meta.model.contextWindow} vs template ${model.contextWindow}`,
        );
      }
    }
  }
}

// Source-scanned literal tables.
function extractQuoted(block: string): string[] {
  return [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}
function extractUnion(source: string, typeName: string, file: string, gate = "gate1"): Set<string> {
  const match = source.match(new RegExp(`export type ${typeName} =([^;]*);`, "m"));
  if (!match) {
    fail(
      gate,
      `could not locate "export type ${typeName}" in ${file} — update validate-ai-drift.ts if it moved`,
    );
    return new Set();
  }
  return new Set(extractQuoted(match[1]));
}

const typesSource = read("lib/domain/ai/types.ts");
const aiProviderIds = extractUnion(typesSource, "AIProviderId", "lib/domain/ai/types.ts");
const aiModelIds = extractUnion(typesSource, "AIModelId", "lib/domain/ai/types.ts");

const validationSource = read("lib/features/settings/validation.ts");
const enumMatch = validationSource.match(/providerId:\s*z\s*\.enum\(\[([^\]]+)\]\)/);
if (!enumMatch) {
  fail(
    "gate1",
    "could not locate the providerId z.enum in lib/features/settings/validation.ts — update validate-ai-drift.ts if it moved",
  );
}
const validationProviderIds = new Set(enumMatch ? extractQuoted(enumMatch[1]) : []);

const providersRegistrySource = read("lib/domain/ai/providers/registry.ts");
const modelMapMatch = providersRegistrySource.match(/const MODEL_MAP[^{]*\{([\s\S]*?)\n\};/);
if (!modelMapMatch) {
  fail(
    "gate1",
    "could not locate MODEL_MAP in lib/domain/ai/providers/registry.ts — update validate-ai-drift.ts if it moved",
  );
}
const modelMapKeys = new Set(
  modelMapMatch
    ? [...modelMapMatch[1].matchAll(/"([^"]+)":\s*\{/g)].map((m) => m[1])
    : [],
);

function assertSetEqual(gate: string, label: string, a: Set<string>, b: Set<string>) {
  for (const x of a) if (!b.has(x)) fail(gate, `${label}: "${x}" present in the former, missing from the latter`);
  for (const x of b) if (!a.has(x)) fail(gate, `${label}: "${x}" present in the latter, missing from the former`);
}

if (aiProviderIds.size > 0) {
  assertSetEqual(
    "gate1",
    "AIProviderId union (types.ts) vs PROVIDER_CATALOG provider ids",
    aiProviderIds,
    catalogProviderIds,
  );
}
if (aiProviderIds.size > 0 && validationProviderIds.size > 0) {
  assertSetEqual(
    "gate1",
    "AIProviderId union (types.ts) vs settings providerId enum (validation.ts)",
    aiProviderIds,
    validationProviderIds,
  );
}
// MODEL_MAP is the legacy no-connection resolver; BYOK-only models (DeepSeek)
// are legitimately absent from it, so this is a subset check, not equality.
for (const key of modelMapKeys) {
  if (!aiModelIds.has(key)) {
    fail("gate1", `MODEL_MAP key "${key}" is not a member of the AIModelId union`);
  }
}
// Every canonical model id must resolve in the catalog — the route's output
// ceiling depends on it regardless of which resolution rung picked the model.
for (const id of aiModelIds) {
  if (!allCatalogModelIds.has(id)) {
    fail("gate1", `AIModelId union member "${id}" has no PROVIDER_CATALOG entry`);
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Gate 2 — catalog completeness for consumed fields
// ─────────────────────────────────────────────────────────────────────────

// The floor institutionalizes the incident lesson: a reasoning-capable model
// with a small output budget burns it on thinking and dies mid-step, before
// emitting a tool call, with zero visible output (finishReason "length").
const REASONING_MAX_OUTPUT_FLOOR = 16_000;

for (const provider of PROVIDER_CATALOG) {
  for (const model of provider.models) {
    if (!model.maxOutput || model.maxOutput <= 0) {
      fail(
        "gate2",
        `${provider.id}/${model.id} has no maxOutput — the chat route now sends this as the default output ceiling`,
      );
      continue;
    }
    if (model.reasoning && model.maxOutput < REASONING_MAX_OUTPUT_FLOOR) {
      fail(
        "gate2",
        `${provider.id}/${model.id} is reasoning-capable but maxOutput ${model.maxOutput} < ${REASONING_MAX_OUTPUT_FLOOR} — reasoning counts against the output budget`,
      );
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Gate 3 — tool inventory ↔ settings-metadata classification
// ─────────────────────────────────────────────────────────────────────────

/**
 * Extract `name: tool({ … description: "…" … })` definitions from a factory
 * file. Matches object-literal keys only (`x: tool({`) — module-level
 * `export const xTool = tool({` client wrappers are deliberately excluded
 * (their names/descriptions come from imported constants instead).
 */
function extractToolDefs(
  rel: string,
): Array<{ name: string; description: string | null }> {
  const source = read(rel);
  const defs: Array<{ name: string; description: string | null }> = [];
  for (const match of source.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*):\s*tool\(\{/gm)) {
    const name = match[1];
    const from = (match.index ?? 0) + match[0].length;
    defs.push({ name, description: extractDescription(source, from, name, rel) });
  }
  if (defs.length === 0) {
    fail("gate3", `no tool definitions found in ${rel} — the extraction regex went stale, update validate-ai-drift.ts`);
  }
  return defs;
}

/**
 * From `from`, find the tool's `description:` and collect its string-literal
 * value (handles `"a" + "b"` concatenation chains and template literals with
 * `${…}` interpolations stripped). Returns null when the description is not
 * a literal in this block (e.g. an imported constant).
 */
function extractDescription(
  source: string,
  from: number,
  name: string,
  rel: string,
): string | null {
  const window = source.slice(from, from + 6000);
  // Boundary excludes needsApproval: approval-gated tools declare it BEFORE
  // their description (create_note, the workflow tools), and it must not
  // terminate the search early.
  const boundary = window.search(/\b(inputSchema|execute)\s*:/);
  const scope = boundary === -1 ? window : window.slice(0, boundary);
  const descAt = scope.indexOf("description:");
  if (descAt === -1) {
    fail("gate4", `tool "${name}" in ${rel} has no description before its schema/execute`);
    return null;
  }
  let i = from + descAt + "description:".length;
  const parts: string[] = [];
  for (;;) {
    while (i < source.length && /[\s+\n]/.test(source[i])) i++;
    const quote = source[i];
    if (quote !== '"' && quote !== "'" && quote !== "`") break;
    i++;
    let literal = "";
    while (i < source.length) {
      const ch = source[i];
      if (ch === "\\") {
        literal += source[i + 1] === "n" ? "\n" : source[i + 1];
        i += 2;
        continue;
      }
      if (quote === "`" && ch === "$" && source[i + 1] === "{") {
        const close = source.indexOf("}", i);
        i = close === -1 ? source.length : close + 1;
        continue;
      }
      if (ch === quote) {
        i++;
        break;
      }
      literal += ch;
      i++;
    }
    parts.push(literal);
  }
  return parts.length > 0 ? parts.join("") : null;
}

/**
 * Factory files scanned for server tools, keyed by the factory name the chat
 * route spreads (createBaseTools → "Base", …). The route cross-check below
 * fails if the route starts spreading a factory this map doesn't cover.
 */
const FACTORY_FILES: Record<string, string> = {
  Base: "lib/domain/ai/tools/registry.ts",
  Editor: "lib/domain/ai/tools/editor-tools.ts",
  Flashcard: "lib/domain/ai/tools/flashcard-tools.ts",
  Workflow: "lib/domain/ai/tools/workflow-tools.ts",
  Data: "lib/domain/ai/tools/data-tools.ts",
  Paper: "lib/domain/ai/tools/paper-tools.ts",
  Workspace: "lib/domain/ai/tools/workspace-tools.ts",
  Organizing: "lib/domain/ai/tools/organizing-tools.ts",
  SiteTheme: "lib/domain/ai/tools/theme-tools.ts",
};

const serverToolDefs = Object.values(FACTORY_FILES).flatMap((file) =>
  extractToolDefs(file),
);

const CLIENT_TOOLS: Array<{ name: string; description: string }> = [
  { name: READ_PAGE_HEADLESS_OR_BROWSER, description: READ_PAGE_HEADLESS_OR_BROWSER_DESCRIPTION },
  { name: OPEN_TAB_AND_READ, description: OPEN_TAB_AND_READ_DESCRIPTION },
  { name: CO_BROWSE_OPEN, description: CO_BROWSE_OPEN_DESCRIPTION },
  { name: CO_BROWSE_ACT, description: CO_BROWSE_ACT_DESCRIPTION },
  { name: READ_CURRENT_PAGE, description: READ_CURRENT_PAGE_DESCRIPTION },
  { name: LIST_TABS, description: LIST_TABS_DESCRIPTION },
  { name: READ_IMAGE_TEXT, description: READ_IMAGE_TEXT_DESCRIPTION },
  { name: VIEW_SCREEN, description: VIEW_SCREEN_DESCRIPTION },
  // Route-attached like the client tools above, but SERVER-executed (a
  // factory taking the turn's ctx, gated on vision) — AI-VIEW-SCREEN-PLAN D14.
  { name: VIEW_IMAGE, description: VIEW_IMAGE_DESCRIPTION },
];

const realToolNames = new Set<string>([
  ...serverToolDefs.map((d) => d.name),
  ...CLIENT_TOOLS.map((t) => t.name),
  // Attached conditionally in the route (native vendor tool or the
  // app-executed Tavily/Brave fallback) under this fixed name.
  "search_web",
]);

const configurable = new Set<string>(ALL_TOOL_IDS);
const internal = new Set<string>(HARNESS_INTERNAL_TOOL_IDS);

for (const id of configurable) {
  if (internal.has(id)) {
    fail("gate3", `tool "${id}" is in BOTH ALL_TOOL_IDS and HARNESS_INTERNAL_TOOL_IDS — classify it exactly one way`);
  }
  if (!realToolNames.has(id)) {
    fail("gate3", `settings metadata lists "${id}" but no such tool exists — stale entry (dead settings toggle)`);
  }
}
for (const id of internal) {
  if (!realToolNames.has(id)) {
    fail("gate3", `HARNESS_INTERNAL_TOOL_IDS lists "${id}" but no such tool exists — stale entry`);
  }
}
for (const name of realToolNames) {
  if (!configurable.has(name) && !internal.has(name)) {
    fail(
      "gate3",
      `tool "${name}" is unclassified — add settings metadata (user-configurable) or add it to HARNESS_INTERNAL_TOOL_IDS in lib/domain/ai/tools/metadata.ts`,
    );
  }
}

// Naming convention. The namespace was mixed until 2026-09-17 — four camelCase
// ids among sixty-one snake_case ones — which cost models a hard
// `NoSuchToolError` whenever they guessed the majority convention for a
// minority name. Held here so the next id cannot reintroduce the split.
const TOOL_ID_PATTERN = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/;
for (const name of realToolNames) {
  if (!TOOL_ID_PATTERN.test(name)) {
    fail(
      "gate3",
      `tool id "${name}" is not snake_case — rename it to match ${TOOL_ID_PATTERN}. Minting rules are in lib/domain/ai/tools/metadata.ts; a rename also needs a LEGACY_TOOL_IDS entry in lib/domain/ai/tools/repair.ts, or old charters and transcripts break quietly.`,
    );
  }
}

// Summon menu coverage. Only core and active-mode tools are advertised in
// full; every other tool is reachable ONLY through its menu line, so a tool
// with no entry is a tool the model can never discover — invisible rather than
// merely unadvertised. The inverse (an entry with no tool) offers the model
// something that cannot be summoned.
for (const name of realToolNames) {
  if (!TOOL_MENU[name]) {
    fail(
      "gate3",
      `tool "${name}" has no TOOL_MENU entry in lib/domain/ai/tools/menu.ts — unadvertised tools are discoverable only through the menu, so this one can never be found`,
    );
  }
}
for (const id of Object.keys(TOOL_MENU)) {
  if (!realToolNames.has(id)) {
    fail("gate3", `TOOL_MENU lists "${id}" but no such tool exists — stale menu entry`);
  }
}
for (const id of [...CORE_TOOL_IDS, ...Object.values(MODE_TOOL_IDS).flat()]) {
  if (!realToolNames.has(id)) {
    fail(
      "gate3",
      `"${id}" is named in CORE_TOOL_IDS/MODE_TOOL_IDS but no such tool exists — it would be advertised as nothing`,
    );
  }
}

// Route cross-checks: the allTools literal must be built from exactly the
// factories/constants this script enumerates, else the gate itself has gone
// stale (e.g. a new create*Tools module added to the route).
const routeSource = read("app/api/ai/chat/route.ts");
// Matches both spread (`...createBaseTools(`) and conditional
// (`editableContentId ? createEditorTools(` ) call sites, plus the imports —
// all resolve to the same factory-name set.
const routeFactories = new Set(
  [...routeSource.matchAll(/\bcreate([A-Za-z]+)Tools\b/g)].map((m) => m[1]),
);
assertSetEqual(
  "gate3",
  "tool factories spread in route allTools vs FACTORY_FILES in this script",
  routeFactories,
  new Set(Object.keys(FACTORY_FILES)),
);
const routeBracketConstants = new Set(
  [...routeSource.matchAll(/^\s+\[([A-Z_]+)\]:/gm)].map((m) => m[1]),
);
const scriptConstants = new Set([
  "READ_PAGE_HEADLESS_OR_BROWSER",
  "OPEN_TAB_AND_READ",
  "CO_BROWSE_OPEN",
  "CO_BROWSE_ACT",
  "READ_CURRENT_PAGE",
  "LIST_TABS",
  "READ_IMAGE_TEXT",
  "VIEW_SCREEN",
  "VIEW_IMAGE",
]);
for (const c of routeBracketConstants) {
  if (!scriptConstants.has(c)) {
    fail(
      "gate3",
      `route registers client tool constant [${c}] that validate-ai-drift.ts does not enumerate — add it to CLIENT_TOOLS`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Gate 4 — prompt/description tool-name references resolve
// ─────────────────────────────────────────────────────────────────────────

// snake_case tokens that legitimately appear in prompt/description prose but
// are NOT tool names. Reviewed entries only — a new unknown token fails the
// gate so it gets classified (real tool reference, typo, or added here).
const NON_TOOL_TOKENS = new Set<string>([
  // placement vocabulary (output-target system)
  "under_chat",
  "under_content",
  "beside_content",
  // `find_clutter` argument VALUES (its `kind` vocabulary), named in its description
  // and in MCP's; they are what the model passes, not tools it can call.
  "stale_tabs",
  "empty_folders",
]);

// Build the full prompt with every capability flag on, in both playbook
// modes (attached context vs ambient awareness are mutually exclusive).
const basePromptCtx = {
  hasImageTools: true,
  hasFlashcardTools: true,
  hasWebSearch: true,
  hasCheckpointTool: true,
  hasBrowserReadTool: true,
  hasTabLauncher: true,
  hasCoBrowseTools: true,
  hasReadCurrentPage: true,
  hasResearchTools: true,
  hasListTabs: true,
  hasItemIteration: true,
  runtimeProviderName: "DeepSeek",
  runtimeModelId: "deepseek-v4-flash",
  openWorkflowTitle: "Example Workflow",
  editableContentId: "00000000-0000-0000-0000-000000000000",
  isChatContent: true,
  chatContentId: "00000000-0000-0000-0000-000000000000",
  autoPronounceDefault: true,
  userContextSection: "user context",
  mentionedContext: "mentioned context",
  rootedContentSection: "rooted content",
  outputTargetSection: "output target",
  checkpointIntegritySection: "integrity",
  pageContextSection: "page context",
  currentPageHint: { url: "https://example.com", title: "Example" },
  viewedContentHint: {
    contentId: "00000000-0000-0000-0000-000000000000",
    title: "Example",
  },
};
const promptText =
  buildSystemPrompt({
    ...basePromptCtx,
    charterContext: "playbook context",
    hasAttachedCharter: true,
  }) +
  "\n" +
  buildSystemPrompt({
    ...basePromptCtx,
    hasAttachedCharter: false,
  });

const descriptionText = [
  ...serverToolDefs.map((d) => d.description ?? ""),
  ...CLIENT_TOOLS.map((t) => t.description),
].join("\n");

const scannedText = `${promptText}\n${descriptionText}`;
const tokenPattern = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g;
const unresolved = new Set<string>();
for (const match of scannedText.matchAll(tokenPattern)) {
  const token = match[0];
  if (realToolNames.has(token)) continue;
  if (NON_TOOL_TOKENS.has(token)) continue;
  unresolved.add(token);
}
for (const token of unresolved) {
  fail(
    "gate4",
    `prompt/description references "${token}" which is not a defined tool — stale tool reference, typo, or add it to NON_TOOL_TOKENS in validate-ai-drift.ts with a rationale`,
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Gate 5 — every AdapterKind has a resolveChatModelFromConnection branch
// ─────────────────────────────────────────────────────────────────────────

// ADAPTER_KINDS' own doc comment: "Extending this requires a matching branch
// in resolveChatModelFromConnection." This gate mechanizes that comment.
for (const kind of ADAPTER_KINDS) {
  if (!providersRegistrySource.includes(`case "${kind}":`)) {
    fail(
      "gate5",
      `AdapterKind "${kind}" has no case branch in resolveChatModelFromConnection (lib/domain/ai/providers/registry.ts) — templates using it can render in settings but never instantiate a model`,
    );
  }
}
for (const template of CONNECTION_TEMPLATES) {
  if (!(ADAPTER_KINDS as readonly string[]).includes(template.adapterKind)) {
    fail(
      "gate5",
      `template "${template.id}" uses adapterKind "${template.adapterKind}" which is not in ADAPTER_KINDS`,
    );
  }
}


// ─────────────────────────────────────────────────────────────────────────
// Gate 6 — database column types agree everywhere
// ─────────────────────────────────────────────────────────────────────────
//
// The drift this gate exists for happened in production (conversation
// c66c8efd, 2026-09-12). The proposal tools and the create route each held a
// hand-copied subset of DataColumnType. When Phase 4 added relation, lookup
// and rollup, no copy grew — so a model asked to link three tables saw no
// relation type in its own schema, built the links as hand-typed text ids,
// and wrote the owner a feature request asking for relations that already
// shipped. The lists are the bug; this gate is the fix.

const IMPLEMENTED_NOT_PROPOSABLE = new Set(["person"]);

{
  const proposable = new Set<string>(AI_PROPOSABLE_COLUMN_TYPES);
  const expected = new Set(
    IMPLEMENTED_COLUMN_TYPES.filter((t) => !IMPLEMENTED_NOT_PROPOSABLE.has(t)),
  );
  assertSetEqual(
    "gate6",
    "AI_PROPOSABLE_COLUMN_TYPES vs IMPLEMENTED_COLUMN_TYPES minus person",
    proposable,
    expected,
  );

  // No tool may re-declare the list. `longText` is the tell: it appears in
  // every hand-copied column-type enum and nowhere else. The shared
  // `proposedColumn` schema lives in the pure column planner
  // (MCP-CHARTERS-AND-SCHEMA-PLAN §B3) so chat and MCP describe columns
  // with ONE schema.
  const SCHEMA_FILE = "lib/domain/data/column-adds.ts";
  const schemaSource = read(SCHEMA_FILE);
  const dataToolsSource = read("lib/domain/ai/tools/data-tools.ts");
  if (!/z\s*\.enum\(\s*AI_PROPOSABLE_COLUMN_TYPES\s*\)/.test(schemaSource)) {
    fail(
      "gate6",
      `${SCHEMA_FILE} no longer builds its column-type enum from AI_PROPOSABLE_COLUMN_TYPES — the proposal tools and the product must not keep separate lists`,
    );
  }
  if (!/export const proposedColumn\s*=/.test(schemaSource)) {
    fail("gate6", `${SCHEMA_FILE} no longer exports the shared \`proposedColumn\` schema`);
  }
  for (const [file, source] of [
    [SCHEMA_FILE, schemaSource],
    ["lib/domain/ai/tools/data-tools.ts", dataToolsSource],
  ] as const) {
    for (const match of source.matchAll(/z\s*\.enum\(\[([\s\S]{0,600}?)\]\)/g)) {
      if (match[1].includes('"longText"')) {
        fail(
          "gate6",
          `${file} declares a literal column-type enum — use the shared \`proposedColumn\` schema so the tools and the product cannot diverge`,
        );
      }
    }
  }

  // Same for the create routes: the one place that decides what a caller may
  // create is lib/domain/data/server/linked-schema.ts.
  for (const routeFile of [
    "app/api/content/data/route.ts",
    "app/api/content/data/batch/route.ts",
  ]) {
    if (read(routeFile).includes('"longText"')) {
      fail(
        "gate6",
        `${routeFile} declares its own set of creatable column types — validation belongs to applyLinkedSchema, which reads AI_PROPOSABLE_COLUMN_TYPES`,
      );
    }
  }

  // Every proposal tool describes columns with the shared schema.
  const proposalTools = [
    "propose_database_columns",
    "propose_output_database",
    "propose_linked_databases",
  ];
  for (const name of proposalTools) {
    if (!dataToolsSource.includes(`${name}: tool({`)) {
      fail("gate6", `${name} is missing from lib/domain/ai/tools/data-tools.ts`);
    }
  }
  const proposedColumnUses = (
    dataToolsSource.match(/\bproposedColumn\b/g) ?? []
  ).length;
  // One import from the shared schema file, and at least one use per proposal tool.
  if (!/import\s*\{[^}]*\bproposedColumn\b[^}]*\}\s*from\s*"@\/lib\/domain\/data\/column-adds"/.test(dataToolsSource)) {
    fail("gate6", "data-tools.ts does not import `proposedColumn` from lib/domain/data/column-adds — a local copy would drift");
  }
  if (proposedColumnUses < proposalTools.length + 1) {
    fail(
      "gate6",
      `only ${proposedColumnUses} references to \`proposedColumn\` in data-tools.ts — every propose_* tool that takes columns must use the shared schema`,
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Gate 7 — run-loop tool schemas describe shape; execute judges
// ─────────────────────────────────────────────────────────────────────────
//
// THE RULE (stated in full in lib/domain/ai/tools/iteration-proposal.ts and
// AI-ARCHITECTURE.md §5): the AI SDK validates a tool's Zod schema BEFORE
// execute, and a miss there is fatal to the call — a raw issue list, no
// teaching, the enumeration it carried gone. So the run-loop tools keep
// refinements OUT of the schema: no `.enum()`, `.min()`, `.max()`, `.int()`,
// `.regex()`, `.refine()`, `.length()`. Vocabularies resolve, bounds clamp
// and nested shapes normalize in execute, which answers a genuine miss with a
// RESULT the model fixes in one step.
//
// Prod fa475acc (2026-09-21): four propose_item_iteration calls in a row died
// at the schema on four different shape misses — half a turn's step budget —
// while every payload named the right database, items and columns. This gate
// makes the next `.max(20)` a build failure instead of a stranded run.

const RUN_LOOP_TOOLS = [
  "propose_item_iteration",
  "record_item_result",
  "record_batch_checkpoint",
  "record_iteration_findings",
  "add_quest_ledger_column",
  // The deliverable a fulfilment run ends with: a schema miss here loses the
  // artifact on the turn's last step (prod f51fa2d8, 2026-09-29 — a finished
  // resume sent as `content` instead of `markdown`). write-args.ts judges.
  "create_docx",
];
const SCHEMA_REFINEMENT_RE = /\.(enum|min|max|int|regex|refine|superRefine|length|email|url|uuid|nonempty)\(/g;

/**
 * Code only: the schema comments legitimately SAY `.max()` when explaining
 * why it is gone ("No `.max()` on the prose fields…"), and the rule comment
 * above the proposal names every refinement it forbids. Strip `//` lines and
 * block comments before scanning so prose about the rule cannot trip it.
 */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");
}

{
  const registrySource = withoutComments(read("lib/domain/ai/tools/registry.ts"));
  for (const name of RUN_LOOP_TOOLS) {
    const start = registrySource.indexOf(`${name}: tool({`);
    if (start < 0) {
      fail("gate7", `${name} is missing from lib/domain/ai/tools/registry.ts — the run-loop tool list in this gate is stale`);
      continue;
    }
    const executeAt = registrySource.indexOf("execute:", start);
    if (executeAt < 0) {
      fail("gate7", `${name} has no execute after its definition — cannot bound its schema block`);
      continue;
    }
    const schemaBlock = registrySource.slice(start, executeAt);
    for (const m of schemaBlock.matchAll(SCHEMA_REFINEMENT_RE)) {
      fail(
        "gate7",
        `${name} carries \`.${m[1]}(\` in its input schema — run-loop schemas describe shape; resolve or clamp this in execute and answer a miss with a teaching result (see iteration-proposal.ts)`,
      );
    }
    // Nested objects are the other half of the rule ("required keys inside
    // a nested object"). Prod 23fd28d6 (2026-09-27): record_item_result's
    // `capture: z.object({ cells: z.record() })` rejected a flat
    // `{ Column: value }` map at the schema — nine correct cells lost to a
    // nesting level — and this gate did not see it because it scanned for
    // refinements only. One `.object(` per run-loop schema: the top level.
    // Anything the model may nest is a `z.record(...)` normalized in execute.
    const nestedObjects = [...schemaBlock.matchAll(/\.object\(/g)].length - 1;
    if (nestedObjects > 0) {
      fail(
        "gate7",
        `${name} nests ${nestedObjects} z.object(...) inside its input schema — a nested object's keys are required at the schema layer; make it z.record(z.string(), z.unknown()) and normalize the shape in execute (see normalizeCaptureArg in iteration-proposal.ts)`,
      );
    }
  }
  // The proposal's contract lives in the pure module so the check script can
  // load it; the registry must use that one, and it must obey the same rule.
  const proposalBlock = (() => {
    const start = registrySource.indexOf("propose_item_iteration: tool({");
    return start < 0 ? "" : registrySource.slice(start, registrySource.indexOf("execute:", start));
  })();
  if (!proposalBlock.includes("inputSchema: ITERATION_PROPOSAL_INPUT")) {
    fail(
      "gate7",
      "propose_item_iteration must take its inputSchema from ITERATION_PROPOSAL_INPUT (lib/domain/ai/tools/iteration-proposal.ts) — the schema the proposal:shape:check fixtures run against",
    );
  }
  const proposalSource = withoutComments(read("lib/domain/ai/tools/iteration-proposal.ts"));
  const schemaStart = proposalSource.indexOf("const proposalItem");
  const schemaEnd = proposalSource.indexOf("export type IterationProposalInput");
  if (schemaStart < 0 || schemaEnd < 0) {
    fail("gate7", "iteration-proposal.ts anchors (`const proposalItem` … `export type IterationProposalInput`) not found — update this gate with the schema's new bounds");
  } else {
    for (const m of proposalSource.slice(schemaStart, schemaEnd).matchAll(SCHEMA_REFINEMENT_RE)) {
      fail(
        "gate7",
        `iteration-proposal.ts schema carries \`.${m[1]}(\` — the rule at the top of that file forbids it; move the judgement into a resolver`,
      );
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Gate 8 — capability tokens: emittable ⊆ CapabilityFlag
// ─────────────────────────────────────────────────────────────────────────
//
// `effectiveCapabilities` (features/capabilities.ts) is the one function
// every routing filter asks "what can this model do". Its outputs come from
// four sources; the feature registry's `CapabilityFlag` union is what a spec
// may REQUIRE. The two drifted silently for a year — `reasoning` was declared
// but never emitted (SCRIBE-PLAN F4) — so this gate pins: every token the
// function can produce is a declared flag. Mutation-tested by deleting
// `"reasoning"` from CapabilityFlag.

{
  const registrySource = read("lib/domain/ai/features/registry.ts");
  const capabilityFlags = extractUnion(
    registrySource,
    "CapabilityFlag",
    "lib/domain/ai/features/registry.ts",
    "gate8",
  );
  const providerTypesSource = read("lib/domain/ai/providers/types.ts");
  const modelCapabilities = extractUnion(
    providerTypesSource,
    "ModelCapability",
    "lib/domain/ai/providers/types.ts",
    "gate8",
  );
  // Id-inferred flags: the literal `out.push("…")` calls in inferCapabilities.
  const capabilitiesSource = read("lib/domain/ai/features/capabilities.ts");
  const inferred = [...capabilitiesSource.matchAll(/out\.push\("([^"]+)"\)/g)].map((m) => m[1]);
  if (inferred.length === 0) {
    fail("gate8", "could not find any out.push(\"…\") in inferCapabilities — update validate-ai-drift.ts if it was restructured");
  }

  const emittable = new Map<string, string>(); // token → where it comes from
  for (const c of modelCapabilities) emittable.set(normalizeCapability(c), `catalog ModelCapability "${c}"`);
  for (const [alias, target] of Object.entries(CAPABILITY_ALIASES)) emittable.set(target, `CAPABILITY_ALIASES["${alias}"]`);
  for (const c of inferred) emittable.set(normalizeCapability(c), `inferCapabilities out.push("${c}")`);
  emittable.set(REASONING_CAPABILITY, "catalog ModelMeta.reasoning posture (REASONING_CAPABILITY)");

  if (capabilityFlags.size > 0 && modelCapabilities.size > 0) {
    for (const [token, origin] of emittable) {
      if (!capabilityFlags.has(token)) {
        fail(
          "gate8",
          `effectiveCapabilities can emit "${token}" (${origin}) but CapabilityFlag (features/registry.ts) does not declare it — a feature could never require it, and the UI's CapabilityChip map would not render it`,
        );
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────
// Report
// ─────────────────────────────────────────────────────────────────────────

if (failures.length > 0) {
  console.error(`ai:drift:check FAILED — ${failures.length} problem(s):\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.error(
    "\nSee docs/notes-feature/work-tracking/AI-DRIFT-GATES-PLAN.md for what each gate protects.",
  );
  process.exit(1);
}

console.log(
  `ai:drift:check passed — ${PROVIDER_CATALOG.length} providers, ${allCatalogModelIds.size} catalog models, ${CONNECTION_TEMPLATES.length} templates, ${realToolNames.size} tools (${configurable.size} configurable, ${internal.size} harness-internal), ${ADAPTER_KINDS.length} adapters, ${AI_PROPOSABLE_COLUMN_TYPES.length} proposable column types`,
);
