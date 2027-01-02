# AI Architecture — the map

The narrative companion to the generated [AI-CAPABILITY-MATRIX.md](AI-CAPABILITY-MATRIX.md).
That doc answers *"what does model X get?"*; this one answers *"how does a chat turn
actually work, which tables decide it, and why is it built that way?"*

References are **file + symbol** (not line numbers — they rot). Verified against
`AI-sys-improve/architecture-map` (post-#156 per-model ceilings + #157 drift gates).
When something here contradicts the code, the code wins — then fix this doc.

---

## 1. The surface map

| Concern | Where |
|---|---|
| Chat route (routing, tools, streamText, persistence) | `app/api/ai/chat/route.ts` (~2.5k lines — most invariants live here) |
| Client chat engine (useChat wiring, client tools, budgets) | `lib/domain/ai/use-conversation-engine.ts` |
| Client persistence binding (save turns, merge usage) | `lib/domain/ai/use-conversation-binding.ts` |
| One chat on screen in several places (who owns a turn, how the others follow) | `lib/domain/ai/conversation-mirror.ts` |
| System prompt assembly (pure string builder, no imports) | `lib/domain/ai/system-prompt.ts` → `buildSystemPrompt()` |
| Provider factories (BYOK adapters, legacy resolver) | `lib/domain/ai/providers/registry.ts` |
| Model catalog (**load-bearing**, see §4) | `lib/domain/ai/providers/catalog.ts` → `PROVIDER_CATALOG` |
| Connection templates (what a BYOK connection serves) | `lib/features/ai-connections/templates.ts` → `CONNECTION_TEMPLATES` |
| Server tools (factories) | `lib/domain/ai/tools/{registry,editor-tools,flashcard-tools,workflow-tools,data-tools,workspace-tools,organizing-tools,paper-tools}.ts` (`organizing` = hygiene reads; shared engine in `lib/domain/organizing/`, also used by MCP `garden_find_clutter`) |
| Client-executed tool contracts (zod-only, client-safe) | `lib/domain/ai/tools/{co-browse-tools,read-page-in-browser,open-tab-and-read}.ts` |
| Tool settings metadata + harness classification | `lib/domain/ai/tools/metadata.ts` (`ALL_TOOL_IDS`, `HARNESS_INTERNAL_TOOL_IDS`) |
| Playbooks (parse, render, binding, checkpoint gate) | `lib/domain/ai/playbooks/` |
| Feature routing (roles, capability filters, fallback) | `lib/domain/ai/features/{registry,router,execute-with-fallback}.ts` |
| Run ledger (iteration/research loop state, a markdown note) | `lib/domain/ai/run-ledger.ts` |
| Prompt caching policy | `lib/domain/ai/prompt-cache.ts` |
| Anomaly chips (failure surfacing in chat) | `components/content/ai/AnomalyChips.tsx` |
| Conversation persistence (Prisma) | `lib/features/conversations/service.ts`; tables `Conversation`, `ConversationMessage` (AI SDK `parts[]` stored verbatim) |

**CI gates over this domain:** `ai:drift:check` (parallel tables, §4/§5),
`ai:matrix:check` (generated matrix freshness), `model-routing:check` (directive
parsing + role specs), `prompt-cache:check` (cache-key identity), `playbooks:check`,
`output-targets:check`. All in the `build` chain, so `pnpm ci:gates` runs them on every PR.

---

## 2. One turn's lifecycle

A "turn" (one assistant message) can span **several HTTP requests** — that fact
explains half of the subtle machinery.

1. **Client** (`use-conversation-engine.ts`): `useChat` with a `DefaultChatTransport`;
   the body resolver sends `providerId`, `modelId`, `modelPinned`, `playbookId`,
   `activePhaseIndex`, `outputTarget`, `browserExtensionAvailable`,
   `coBrowseAvailable`, page/viewed hints. It never sends `connectionId`.
2. **Route resolves the model** through the ladder (§3), producing the
   *executed vendor + bare model id* and a `modelRoute` stamp for the message.
3. **Middleware wraps the model**: `defaultSettingsMiddleware` applies temperature
   (via `resolveModelTemperature` — o-series/Kimi are forced to 1) and the output
   ceiling (§4), plus `rateLimitRetryMiddleware` (5 retries, 1s→30s backoff). This is
   the ONLY place temperature/maxOutputTokens are set — `streamText()` itself passes
   neither.
4. **History is dieted** before conversion: `applyUserContextMarks` (the user's own
   marks — `lib/domain/ai/context-marks.ts`, stubs only) runs FIRST, then the rule
   folds in `context-diet.ts` (perception/turn folds, write inputs, bulk reads,
   reasoning strip, dedupe, OpenAI item ids). Model path only; `originalMessages`
   and persistence keep every byte. The context ledger (`context-ledger.ts`) shows
   the same verdicts in the UI.
5. **Tools are assembled** (§5) and filtered by user `toolConfig`; the system prompt
   is built from capability flags derived from the final tool set (`"search_web" in
   tools`, etc.), so prompt sections and tools can't disagree.
6. **`streamText` runs the step loop** with `stopWhen: stepCountIs(…)` (§6) and
   `toolChoice: "auto"`. Server tools execute inline; reaching a **client-executed
   tool ends the HTTP stream** at that tool call.
7. **Client executes** the browser/co-browse tool via the extension bridge, then
   `sendAutomaticallyWhen` decides whether to auto-continue the turn with a new
   request. The predicate (`lastMessageHasResolvedBrowserRead`, engine) is
   **deliberately narrow** — it fires only when the last step's parts are all settled
   browser-tool parts. Using the SDK's generic "complete with tool calls" predicate
   would defeat the step cap by resuming turns the server intentionally ended.
8. **Persistence**: the binding saves the message with `parts[]` verbatim.
   `mergeTurnUsageMetadata` (`use-conversation-binding.ts`) **accumulates usage
   across all requests of the turn and keeps the TERMINAL request's finishReason**.
   Why: the 2026-08-08 DeepSeek failure was mis-diagnosed from metadata frozen at
   request #1 ("tool-calls", 659 tokens) while the terminal request died at the
   output cap ("length", 4096).
   The sidebar, full page and chat blocks each run their own `useChat`, so only the
   surface that sent a turn saves it; the rest show its live transcript and reload
   when it settles (`conversation-mirror.ts`, gate `conversation:mirror:check`).
9. **Anomaly chips** (`AnomalyChips.tsx`) render failure states from the persisted
   record — terminal `finishReason: "length"`, tool errors, captcha detection.
   Chips are a *view* over persisted parts/metadata; new anomaly kinds are derivation
   changes, not new storage.

---

## 3. Model resolution ladder

In `route.ts` POST, in precedence order ("rung" comments in the code):

0. **Playbook phase directive** — only when the user hasn't pinned a model
   (`modelPinned`), via `resolvePlaybookModelRoute()`; unresolved directives emit a
   user-visible notice, never a silent substitution.
1. **Explicit `connectionId`** — dead path from the chat UI today.
2. **Preset match** — `providerId` matched against the user's connections by
   `presetId`. This is the normal BYOK path (DeepSeek, etc.).
3. **Namespaced-model match** — `provider/model` ids against gateway connections.
4. **Straight-faced refusal** — explicit selection that resolves nothing → HTTP 422
   `MODEL_UNAVAILABLE` (never a silent model swap).
5. **Feature route** — no explicit pick → `resolvePrimaryRoute(userId, "chat")` with
   capability + context-window filters.
6. **Legacy resolver** — `MODEL_MAP` in `providers/registry.ts` (canonical id →
   provider string); BYOK-less use throws `BYOKRequiredError` → 402 unless the env
   gateway (`AI_USE_GATEWAY=true`) is on.

**Executed vendor**: for namespaced ids the prefix before the first `/` names the
vendor that actually runs the request; the bare id (after the `/`) is what the
catalog is consulted with. This single derived identity feeds native-search
eligibility, reasoning config, PDF handling, and the output ceiling.

---

## 4. The parallel tables (and why the catalog is load-bearing)

The same model facts live in **five places**, each consumed by different code:

| Table | Consumed by |
|---|---|
| `PROVIDER_CATALOG` (`providers/catalog.ts`) | Output ceiling (`getModelMeta().maxOutput`), reasoning posture (`buildProviderOptions`), settings display |
| `CONNECTION_TEMPLATES` (`ai-connections/templates.ts`) | What a BYOK connection seeds/serves; model pickers |
| `AIProviderId` / `AIModelId` unions (`lib/domain/ai/types.ts`) | Compile-time typing — `ModelMeta.id` IS `AIModelId`, so adding a catalog model forces a union edit |
| Settings `providerId` z.enum (`lib/features/settings/validation.ts`) | Persisted user settings validation |
| `MODEL_MAP` (`providers/registry.ts`) | Legacy no-connection resolver only (subset of the union; BYOK-only models are legitimately absent) |

**History:** the 2026-08-08 prod incident happened because DeepSeek existed in the
templates but not the catalog — so no reasoning config existed for it, and the flat
4096 default output cap truncated its reasoning-heavy steps mid-thought
(`finishReason: "length"`, zero visible output). The fix (#156) made `maxTokens`
resolve as: user's explicit setting → `getModelMeta(bareId).maxOutput` → provider
default; a stored `4096` is normalized to "unset" (it was the legacy imposed default,
never a deliberate choice). That turned catalog absence from "cosmetic" into
"behavioral", which is why `ai:drift:check` gate 1 now enforces coverage and gate 2
enforces a 16k `maxOutput` floor for reasoning-capable models (thinking bills
against the output budget).

**Reasoning config** (`buildProviderOptions` in route.ts): anthropic → thinking
budget for `reasoning: "enabled"` models; google → `includeThoughts`; deepseek →
adaptive thinking, plus `reasoningEffort: "low"` when the turn is inside an approved
item-iteration (**mechanical run** — read→record→next needs no open-ended
deliberation; the effort knob limits thinking *spend*, whereas an output cap only
truncates thinking *after* it is generated and billed). OpenAI o-series needs no
config (`reasoning: "auto"` — emits on its own).

---

## 5. The tool system

**Assembly** (route.ts `allTools`): `createBaseTools` + `createFlashcardTools` +
`createWorkflowTools` + `createDataTools` + `createPaperTools` (the research
reader's search / full text / connections / save, RESEARCH-READER-PLAN §8) +
(`editableContentId` ? `createEditorTools`) + conditionally
the client-executed browser tools (`browserExtensionAvailable` →
`read_page_headless_or_browser`, `open_tab_and_read`; `coBrowseAvailable` →
`co_browse_open`, `co_browse_act`, `read_current_page`, `list_tabs`) + `search_web`
(provider-native for anthropic/openai/google/xai; app-executed Tavily/Brave fallback
for everyone else — **no search connection = no search tool at all** for those
vendors). When the extension is reachable, plain `read_page` is removed so
`read_page_headless_or_browser` is the single reader.

**Classification invariant** (drift gate 3): every tool is either
user-configurable (settings metadata in `tools/metadata.ts` and its per-module
siblings) or harness-internal (`HARNESS_INTERNAL_TOOL_IDS` — loop-state and approval
plumbing the user must not be able to disable, plus the browser tools, which are
gated by extension availability and their own trust settings instead). A new tool
that is neither fails the build.

**Client-executed tools have no server `execute`** — the stream ends at the call;
continuation is the client predicate described in §2 step 6. If a turn ends at the
step cap with a *server* tool resolved, that is a deliberate stop, not a bug.

### Tool input contracts — the principles (2026-09-21)

The AI SDK validates a tool's Zod schema **before** `execute`. A miss at that layer
is fatal to the whole call and returns a raw issue list that echoes the entire
input — it never reaches code that could have understood it. Prod `fa475acc`:
four `propose_item_iteration` calls in a row died on four *shape* misses (a string
where an object was expected; `databaseId` for `database`; `columns: []`; 21
columns against `.max(20)`) while every payload named the right database, items
and columns. Half the turn's step budget, and "nothing recorded". These principles
exist so that class cannot recur; drift **gate 7** enforces the first one.

1. **Schemas describe shape; execute judges.** A run-loop tool's `inputSchema`
   carries field names, primitive types, `.optional()`, `.describe()`, and unions
   of shapes the model has actually sent — never `.enum()`, `.min()`, `.max()`,
   `.int()`, `.regex()`, `.refine()`, or required keys inside a nested object.
   Vocabularies resolve, bounds clamp, nested objects normalize — in execute.
   Gate 7 checks both halves: refinements, and any `z.object(` nested inside a
   run-loop schema (prod `23fd28d6`, 2026-09-27: `capture: z.object({ cells })`
   rejected a flat `{ Column: value }` map that was semantically complete; it is
   now a `z.record` read by `normalizeCaptureArg` either way —
   `ITERATION-RUN-HARNESS-FIXES-PLAN.md` P4).
2. **A miss costs one step, never the enumeration.** When execute genuinely cannot
   proceed it returns a *result* — `ok: false`, a `refusal` saying what was received
   and what is accepted, a `nextAction` — that the model fixes in one call. It never
   throws, and it never asks the model to re-do the expensive part.
3. **Same concept, same key, everywhere.** The sibling tools say `databaseId`; a
   nested `database` was the harness's inconsistency, and the model's "wrong" guess
   was the consistent one. Accept every key the model has used for a concept, and
   mint new ones to match their siblings.
4. **Bounds live where the limit lives.** "≤ 20 columns" was arbitrary from the
   model's side; the *table* knows which names are columns, so the preflight
   answers "these four aren't" — a real fact instead of a number.
5. **A refusal teaches.** Received value, accepted values, the fix. A raw Zod dump
   is none of those.

The rule is stated in full at the top of `lib/domain/ai/tools/iteration-proposal.ts`
(the proposal's pure contract, also loaded by `pnpm proposal:shape:check`, whose
fixtures are the four production payloads). Companion doctrine for read tools:
`data-tools.ts` ("validation lives in execute, where every miss returns a teaching
message"); for `record_item_result`, the status-resolution comment in the registry.

**Two agentic harnesses** compose over these tools, both using the **run ledger**
(a markdown note, `run-ledger.ts` — loop state lives in the ledger + message parts,
never in model memory):

- **Research**: `propose_research_run` (approval-gated) → reads + `extract_structured`
  → `record_research_findings` closes.
- **Per-item iteration**: `propose_item_iteration` (approval-gated; items get tiered
  stable keys — URL when observed, label-slug otherwise) → per item: read/act →
  `record_item_result` → optional `record_batch_checkpoint` every `batchSize` items
  (#156: the harness holds new reads until the checkpoint is recorded) →
  roll-up note + `record_iteration_findings` closes. Budgets are derived
  **client-side from message history** (server tools record items, so a client
  counter would drift) and enforced as a soft-stop at the read tools — fail-open,
  mid-item acting never breaks.

---

## 6. Step budgets

`stopWhen: stepCountIs(…)` in route.ts — the server-side safety ceiling:

| Situation | Steps | Why |
|---|---|---|
| Plain chat | 7 | Default bound on tool loops |
| Editable document open | 8 | One extra step for the edit round-trip |
| Approved research run | `pageBudget × 2 + 4` (budget ≤ 40) | Read + extract per page + overhead |
| Approved item iteration | `itemBudget × (3 + deliverables + 1) + 8` (budget ≤ 200; `stepsPerItem` may override, 2–20) | Three research steps, one per declared **deliverable** (`create_docx`, `update_row`, …), one `record_item_result` per item, plus proposal/close overhead. With no deliverables this is the old `× 4 + 8`. `computeIterationStepCap` in `iteration-proposal.ts` |

Budgets are recomputed server-side each request by rescanning `body.messages` for
approved proposal parts (and reset when the closing record appears) — the server
never trusts a client-claimed number.

**The reserved tail (2026-09-22, prod `5e5b739d`).** A one-item *fulfilment* run
(research → resume → `create_docx` → `update_row` → record → close) under the
screening cap spent all 12 steps on reads and closed with a report. Two rules now
hold inside an item run: `prepareStep` narrows `activeTools` to the run's
deliverables + `record_item_result` + `record_iteration_findings` for the turn's
last `deliverables + 2` steps (the final-step text reservation generalised — research
cannot consume the writes), and every step appends a one-line harness notice with
the steps remaining and what the tail is for. The model never again learns the
budget at the step it runs out.

---

## 7. Playbook injection (three mutually exclusive modes)

1. **Explicit attach** (`body.playbookId`): progressive disclosure — standing rules +
   **the active phase only** + a phase TOC + a manifest of the playbook's
   `[[wiki-link]]` references (traced on demand via `getCurrentNote`, never
   preloaded). Checkpoint cadence: checkpoint then STOP (the model has not seen the
   next phase's text).
2. **Rooted execution** (chat rooted in a playbook + execution-shaped user text):
   whole playbook injected; continue-immediately cadence.
3. **Ambient awareness** (rooted in a playbook, not asked to run): one-liner hint
   only.

Weak-model hardening: once a playbook is resolved, `search_playbooks` is removed
from the tool set and the playbook is **bound to the latest user message**
(`playbooks/message-binding.ts`) — system context alone proved insufficient
(a smoke trace showed DeepSeek re-opening the rooted note despite a correctly
injected Active Playbook section). `phase_checkpoint` pauses phases for approve /
revise / approve-with-tweaks verdicts and maintains the run ledger;
`checkpoint-gate.ts` adds runtime proof requirements before approval can be
requested.

---

## 8. Prompt caching

`prompt-cache.ts` `buildPromptCachePolicy`: **app-managed keys are OpenAI-only**
(`supportsOpenAIPromptCaching` per model). The cache key is
`digest(userId, playbookId, playbookContext, tool set)` — insensitive to tool
*order*, rotated by playbook edits and phase advances, isolated per user.
Anthropic is cached through a moving breakpoint: `withAnthropicCacheBreakpoint`
marks the last message of every step (ephemeral, 5-minute lifetime; writes 1.25×,
reads 0.1×). This reverses the 3.2.2 "no paid cache writes" policy (2026-09-30):
an agentic turn re-reads its prefix every step, so the read discount dominates.
While an approval is pending, the chat engine sends ONE cache volley shortly before
a short-lived cache would lapse (`cache-volley.ts`: Anthropic and pre-5.6 OpenAI;
GPT-5.6+ caches live 30 minutes and need none). The route builds the volley through
its normal path, with the transcript cut at the approval step (`warmOnly`), so its
prefix is the one the continuation extends. DeepSeek caches automatically server-side — its hit
rate is visible only via `cachedInputTokens` in persisted usage (#156). The system
prompt is ordered cache-friendly: stable playbook context precedes run-specific
sections (`buildSystemPrompt` section ordering).

### Provider seam principles (2026-09-30)

Owner-endorsed after the gpt-6 cache freeze (ITERATION-RUN-HARNESS-FIXES §10). They are absolutes, not heuristics:

- **One prompt per turn.** The system prompt and the tool list are fixed at a turn's first request; the requests of one turn differ by appended history only. A charter's turn-scoped data (the current phase, the item's rows) may differ between turns, never between the requests of one. Anything that would change the prompt mid-turn is present from the first request or waits for the next turn. In code: system-prompt flags read `isOffered` (base policy + charter binding, never a summon); a bound charter advertises `CHARTER_TURN_TOOLS` from its first request; the reserved tail is enforced when a tool runs (`tailGate` → `tailRefusalNotice`), never by narrowing `activeTools`. A request that departs from this is a full cache miss.
- **Provider state in the transcript is not ours to diet.** Parts a provider authored for its own round-trip — Anthropic's signed thinking, OpenAI's encrypted reasoning under `store: false` — are carried back whatever their size. Context diet removes only content we generated or fetched. (`stripReasoningForResend` keeps both; the cache freeze was this rule broken.)
- **A model we allow is a model we own.** An id that can reach a provider has our own capability row driving the adapter (`openaiModelReasons` → `forceReasoning`, `resolveModelTemperature`, the pricing row); the adapter's built-in model list is never the source of truth. New releases are watched against these rows rather than discovered in production.

---

## 9. Changing things safely

**Add a model** → catalog entry (`PROVIDER_CATALOG`) **and** `AIModelId` union
**and** (if newly seeded) the template's `defaultModels`. `ai:drift:check` gate 1/2
names anything missed; `pnpm ai:matrix` regenerates the matrix.

**Add a provider** → template + catalog provider + `AIProviderId` union + settings
z.enum + adapter branch in `resolveChatModelFromConnection` (+ `ADAPTER_KINDS` if a
new adapter kind). Gates 1 and 5 enforce; the matrix's "Adapter branch" column
shows a **MISSING** marker if the scan disagrees.

**Add a tool** → define it in a factory (or as a client contract), then classify it:
settings metadata or `HARNESS_INTERNAL_TOOL_IDS`. Gate 3 fails until you decide.
If prompt text or another tool's description references it by name, gate 4 keeps
those references honest — and catches the rename-but-forgot-the-prose case.

**Add or change a run-loop tool's input schema** → keep it describe-only (§5 "Tool
input contracts"); put vocabularies, bounds and nested-shape normalization in
execute, answering a miss with a teaching result. Gate 7 fails the build on any
`.enum()` / `.min()` / `.max()` / refinement in `propose_item_iteration`,
`record_*` or `add_quest_ledger_column`; `proposal:shape:check` proves the
production payloads still reach execute.

**Change the system prompt** → `prompt-cache:check` pins cache-key behavior;
gate 4 re-validates tool-name references; remember section order is part of the
caching design.

**Change tool loop behavior** → the resume predicate (§2 step 7), the step-cap
formulas (§6), and the budget derivations are each deliberately narrow; read their
doc comments before "fixing" them — every one encodes a lesson from a production
failure.
