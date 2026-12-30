/**
 * AI Chat API Route
 *
 * POST /api/ai/chat — Streaming chat endpoint.
 *
 * Flow: requireAuth() → validate → load user settings →
 *       resolveChatModel() → applyMiddleware() → createBaseTools() →
 *       streamText() → toUIMessageStreamResponse()
 *
 * The response uses AI SDK's streaming format, consumed by
 * useChat() on the client.
 *
 * Messages arrive as UIMessage[] (with parts arrays) from AI SDK v6's
 * useChat hook. We use convertToModelMessages() to convert them for
 * streamText().
 *
 * Streaming observability: setup work runs under a withSpan. The
 * streamText call gets a startSpan/onFinish pair so the stream's lifetime
 * (which outlives this function) is captured. The span carries its own
 * trace_id so onFinish — which fires after ALS scope exits — still
 * emits with the correct trace association.
 */

import {
  APICallError,
  RetryError,
  streamText,
  generateText,
  convertToModelMessages,
  stepCountIs,
  NoSuchToolError,
  UI_MESSAGE_STREAM_HEADERS,
} from "ai";
import type { UIMessage } from "ai";
import {
  LEGACY_TOOL_IDS,
  countTurnSteps,
  repairToolInputJson,
  resolveToolNameAlias,
} from "@/lib/domain/ai/tools/repair";
import {
  CORE_TOOL_IDS,
  MODE_TOOL_IDS,
  activationsFromHistory,
  buildToolMenu,
  type ToolFamily,
} from "@/lib/domain/ai/tools/menu";
import type { ExtraMenu } from "@/lib/domain/ai/tools/menu";
import { SCRIBE_ALWAYS_LOADED } from "@/lib/domain/ai/scribe/tool-risk";
import {
  SUMMON_TOOL_ID,
  createSummonTool,
  estimateToolSchemaTokens,
} from "@/lib/domain/ai/tools/summon";
import { isResumableConfigured } from "@/lib/domain/ai/resumable/redis";
import { getStreamContext } from "@/lib/domain/ai/resumable/context";
import {
  associateStream,
  clearActiveStream,
  getActiveStreamId,
} from "@/lib/domain/ai/resumable/association";
import type { JSONContent } from "@tiptap/core";
import { extractSearchTextFromTipTap } from "@/lib/domain/content/search-text";
import { stripPrivateContent } from "@/lib/domain/content/private-content";
import { requireAuth } from "@/lib/infrastructure/auth";
import { foreignPostRefusal } from "@/lib/infrastructure/auth/own-page";
import { getUserSettings } from "@/lib/features/settings";
import { getChatContextBody } from "@/lib/features/chat-contexts";
import { renderPageContextSection } from "@/lib/domain/browser-extension/page-context";
import {
  buildPromptCachePolicy,
  mergeAIProviderOptions,
  summarizePromptCacheUsage,
  withAnthropicCacheBreakpoint,
  type AIProviderOptions,
  type PromptCacheUsageLike,
} from "@/lib/domain/ai/prompt-cache";
import { trimToLastStepStart } from "@/lib/domain/ai/cache-volley";
import { computeTurnCost } from "@/lib/features/ai-connections/usage/pricing";
import {
  resolveChatModel,
  resolveChatModelFromConnection,
  BYOKRequiredError,
} from "@/lib/domain/ai/providers/registry";
import { isGatewayEnabled } from "@/lib/domain/ai/providers/gateway";
import {
  PROVIDER_CATALOG,
  getModelMeta,
} from "@/lib/domain/ai/providers/catalog";
import { measureToolDefinitionChars } from "@/lib/domain/ai/tool-definition-size";
import {
  applyUserContextMarks,
  dedupeRepeatedToolParts,
  stripOpenAIItemIdsFromModelMessages,
  stripOpenAIItemReferences,
  stripReasoningForResend,
  supersedeBulkReads,
  supersedePerceptionHistory,
  supersedeWriteInputs,
  teachDeniedApprovals,
} from "@/lib/domain/ai/context-diet";
import {
  CHARTER_TAIL_EXTRA,
  CHARTER_TURN_TOOLS,
  tailRefusalNotice,
  withBudgetNotice,
  CHARTER_TURN_DELIVERABLES,
  computeIterationStepCap,
  continuationStepCap,
  reservedTailSize,
  reservedTailTools,
  stepsRemainingNotice,
} from "@/lib/domain/ai/tools/iteration-proposal";
import { effectiveBulkReadThreshold } from "@/lib/features/settings/validation";
import {
  MAX_STEP_SUMMARIES,
  type MaxTokensSource,
  type StepCapSource,
  type TurnSegment,
  type TurnStepSummary,
} from "@/lib/domain/ai/turn-diagnostics";
import {
  openaiModelReasons,
  resolveModelTemperature,
} from "@/lib/domain/ai/model-constraints";
import {
  DEFAULT_OUTPUT_TARGET,
  getLatestUserMessageOutputTarget,
  parseOutputTarget,
  renderOutputTargetInstruction,
} from "@/lib/domain/ai/output-target";

/**
 * Build per-provider `providerOptions` for streamText based on the
 * model's reasoning posture in the catalog. Returns undefined when no
 * options are needed so we don't pass empty objects through. Session 6.
 */
function buildProviderOptions(
  providerId: string,
  modelId: string,
  opts?: {
    /**
     * True when this turn runs inside an approved item-iteration — the
     * steps are mechanical (read → record → next), so hybrid-thinking
     * models get low reasoning effort instead of open-ended deliberation.
     */
    mechanicalRun?: boolean;
  },
): AIProviderOptions | undefined {
  const model = PROVIDER_CATALOG
    .find((p) => p.id === providerId)
    ?.models.find((m) => m.id === modelId);
  if (!model || !model.reasoning) return undefined;

  if (providerId === "anthropic" && model.reasoning === "enabled") {
    return {
      anthropic: {
        thinking: {
          type: "enabled",
          budgetTokens: model.thinkingBudgetTokens ?? 5_000,
        },
      },
    };
  }
  if (providerId === "google" && model.reasoning === "enabled") {
    return {
      google: {
        thinkingConfig: { includeThoughts: true },
      },
    };
  }
  if (providerId === "deepseek") {
    // Hybrid-thinking control (@ai-sdk/deepseek): "adaptive" lets the model
    // decide when to think; reasoningEffort caps how long. Effort is the
    // regulator that actually limits thinking spend — output-token caps only
    // truncate reasoning AFTER it is generated and billed, which is how the
    // 2026-08-08 iteration run died. Outside mechanical runs the effort knob
    // is omitted so the provider default applies.
    return {
      deepseek: {
        thinking: { type: "adaptive" },
        ...(opts?.mechanicalRun ? { reasoningEffort: "low" } : {}),
      },
    };
  }
  return undefined;
}

/**
 * Compact label of the reasoning config applied to this turn — persisted in
 * the segment record (self-describing turns) so a transcript shows whether a
 * hybrid-thinking model ran with effort capped. Mirrors buildProviderOptions'
 * branches; keep in sync when adding a vendor there.
 */
function describeReasoningConfig(
  vendorId: string,
  hasReasoningOptions: boolean,
  mechanicalRun: boolean,
): string | null {
  if (!hasReasoningOptions) return null;
  if (vendorId === "deepseek") {
    return mechanicalRun ? "deepseek:adaptive+low" : "deepseek:adaptive";
  }
  if (vendorId === "anthropic") return "anthropic:thinking";
  if (vendorId === "google") return "google:include-thoughts";
  return `${vendorId}:reasoning`;
}
import {
  getConnectionWithKey,
  listConnections,
  lookupTemplate,
  ConnectionNotFoundError,
} from "@/lib/features/ai-connections";
import {
  addAutoAssociation,
  appendMessage,
  ensureConversationContentNode,
} from "@/lib/features/conversations";
import { publishEvent } from "@/lib/domain/notifications";
import {
  noteNativeSearchRejection,
  resolveNativeWebSearchTool,
  supportsNativeWebSearch,
} from "@/lib/domain/ai/acquisition";
import { userHasSearchConnection } from "@/lib/domain/ai/acquisition/search/resolve";
import { createAppWebSearchTool } from "@/lib/domain/ai/acquisition/search/tool";
import { repairDanglingToolCalls } from "@/lib/domain/ai/repair-dangling-tools";
import { compactToolOutputs } from "@/lib/domain/ai/compact-tool-outputs";
import { extractContentIdsFromToolCall } from "@/lib/domain/ai/tools/content-id-args";
import {
  resolvePrimaryRoute,
} from "@/lib/domain/ai/features";
import type {
  ConnectionView,
  ConnectionWithKey,
} from "@/lib/features/ai-connections";
import {
  applyMiddleware,
  unsupportedParameterMiddleware,
  defaultSettingsMiddleware,
  rateLimitRetryMiddleware,
} from "@/lib/domain/ai/middleware";
import { buildSystemPrompt } from "@/lib/domain/ai/system-prompt";
import { applyScribeToolPolicy } from "@/lib/domain/ai/scribe/policy";
import { readScribeLedger, recordScribeLedger, renderLedgerForPrompt } from "@/lib/domain/ai/scribe/ledger";
import { scribeSection } from "@/lib/domain/ai/scribe/prompt";
import {
  scribeIncludedLanguageModel,
  scribeIncludedModel,
  scribeSummaryWriter,
} from "@/lib/domain/ai/scribe/included";
import { SCRIBE_INCLUDED_PROVIDER_ID } from "@/lib/domain/ai/scribe/rungs";
import type { ScribeToolContext } from "@/lib/domain/ai/scribe/types";
import { createBaseTools } from "@/lib/domain/ai/tools";
import { createAddressBook } from "@/lib/domain/ai/egress/addresses";
import { createEditorTools } from "@/lib/domain/ai/tools";
import { createFlashcardTools } from "@/lib/domain/ai/tools";
import { createWorkflowTools } from "@/lib/domain/ai/tools";
import { createDataTools } from "@/lib/domain/ai/tools";
import { createPaperTools } from "@/lib/domain/ai/tools";
import { createWorkspaceTools } from "@/lib/domain/ai/tools/workspace-tools";
import { createOrganizingTools } from "@/lib/domain/ai/tools/organizing-tools";
import { createSiteThemeTools } from "@/lib/domain/ai/tools/theme-tools";
import { workspacePromptHint } from "@/lib/domain/ai/tools/workspace-tools-pure";
import { loadAiWorkspaces } from "@/extensions/workplaces/server/ai-visibility";
import { resolveAiOpen } from "@/lib/domain/content/open-link-preferences";
import {
  readPageInBrowserTool,
  openTabAndReadTool,
  coBrowseOpenTool,
  coBrowseActTool,
  readCurrentPageTool,
  listTabsTool,
  readImageTextTool,
  viewScreenTool,
  createViewImageTool,
} from "@/lib/domain/ai/tools/registry";
import {
  READ_IMAGE_TEXT,
  describeImageMention,
  ocrAttachmentBlock,
  type OcrExtractionProfile,
} from "@/lib/domain/ai/tools/read-image-text";
import { VIEW_SCREEN } from "@/lib/domain/ai/tools/view-screen";
import { VIEW_IMAGE } from "@/lib/domain/ai/tools/view-image";
import { deliverScreenCaptures, screenDeliveryMode } from "@/lib/domain/ai/screen-delivery";
import { READ_PAGE_HEADLESS_OR_BROWSER } from "@/lib/domain/ai/tools/read-page-in-browser";
import { OPEN_TAB_AND_READ } from "@/lib/domain/ai/tools/open-tab-and-read";
import {
  CO_BROWSE_OPEN,
  CO_BROWSE_ACT,
  READ_CURRENT_PAGE,
  LIST_TABS,
} from "@/lib/domain/ai/tools/co-browse-tools";
import { effectiveCapabilities } from "@/lib/domain/ai/features/capabilities";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { logger, spanPayload, startSpan, withRouteTrace, withSpan } from "@/lib/core/logger";
import {
  REPEAT_GUARDED_TOOLS,
  repeatedCallKey,
  repeatedCallNotice,
} from "@/lib/domain/ai/tools/repeat-guard";
import {
  excerptAt,
  findPrefixDivergence,
  fingerprintPrompt,
  serializePromptForDiag,
  type PrefixFingerprint,
} from "@/lib/domain/ai/prompt-prefix-diag";
import { readRunLedgerCaptureConfig } from "@/lib/domain/ai/run-ledger";
import {
  MASTER_LEDGER_META_KEY,
  listQuestLabels,
  parseQuestInfo,
  tableColumnKeys,
} from "@/lib/domain/ai/quests";
import { after } from "next/server";
import { assembleFolderChatContext } from "@/extensions/studio/server/source-selection";
import { refreshContextOnAccess } from "@/lib/domain/ai-context/context-refresh";
import { ensureFolderContextFresh } from "@/lib/domain/ai-context/gate";
import type { SummaryWriter } from "@/lib/domain/ai-context/context-refresh";
import { assembleFolderCapsule } from "@/lib/domain/ai-context/capsule";
import { collectWikiLinkRefs } from "@/lib/domain/editor/wiki-link-refs";
import {
  parseCharter,
  type CharterReference,
} from "@/lib/domain/ai/charters/parse";
import {
  getPhaseModelDirective,
  type PhaseModelResolution,
} from "@/lib/domain/ai/charters/model-directives";
import {
  resolveCharterModelRoute,
  describeUnresolvedDirective,
} from "@/lib/domain/ai/model-route-resolver";
import type {
  ModelRouteSource,
  ResolvedModelRoute,
} from "@/lib/domain/ai/model-directive";
import { renderCharterSection } from "@/lib/domain/ai/charters/render";
import { CHARTER_SCHEMA_PREFLIGHT } from "@/lib/domain/ai/charters/schema-preflight";
import { collectColumnLinkIds, parseColumnAnchor } from "@/lib/domain/data/column-anchor";
import { isUuid, onlyUuids } from "@/lib/domain/content/uuid";
import { describeLinkedColumns } from "@/lib/domain/data/server/column-links";
import { describeHeldContent } from "@/lib/domain/ai-context/holds-index";
import { resolveCharterLinks } from "@/lib/domain/ai/charters/references";
import { buildCharterIngest } from "@/lib/domain/ai/charters/ingest";
import { autoApprovedToolsFrom } from "@/lib/domain/ai/tools/approval-policy";
import type { ParsedCharter } from "@/lib/domain/ai/charters/parse";
import { getServerExtensions } from "@/lib/domain/editor/extensions-server";
import {
  isCharterMetadata,
  isCharterNodeId,
} from "@/lib/domain/ai/charters/registry";
import { countStarterPlaceholderPhases } from "@/lib/domain/ai/charters/starter";
import {
  configurePhaseCheckpointGate,
  createPhaseCheckpointGate,
  recordCompletedPhaseTools,
  recordCompletedPhaseToolsFromMessages,
  renderPhaseCheckpointGateInstruction,
} from "@/lib/domain/ai/charters/checkpoint-gate";
import {
  bindCharterToLatestUserMessage,
  requestsRootedCharterExecution,
} from "@/lib/domain/ai/charters/message-binding";
import {
  extractCharterOutputDirectives,
  type CharterOutputDirective,
} from "@/lib/domain/ai/charters/output-directives";
import { OWNER_CONVERSATION } from "@/lib/features/conversations/owner-scope";

const ROUTE_PATH = "/api/ai/chat";

/**
 * The first @-mentioned node that is a charter (marked note/folder), or
 * null. Bounded to the mention cap; one metadata read per candidate.
 */
async function firstCharterMention(
  userId: string,
  mentioned: unknown,
): Promise<string | null> {
  if (!Array.isArray(mentioned)) return null;
  const ids = mentioned
    .filter((id): id is string => typeof id === "string" && id.length > 0)
    .slice(0, 6);
  for (const id of ids) {
    if (await isCharterNodeId(userId, id)) return id;
  }
  return null;
}

/** Last fingerprinted prompt per conversation for the opt-in prefix diagnostic (bounded). */
const promptPrefixDiagState = new Map<
  string,
  { fingerprint: PrefixFingerprint; serialized: string; requestStartedAt: string }
>();

/**
 * Gate + capsule for ONE folder reference — a chat mention pill, a playbook
 * [[link]], or a folder wiki-linked from a mentioned note — rendered as a
 * prompt section per the D5 ladder (fresh capsule / stale capsule flagged /
 * honest absence / name-only when opted out). Never throws.
 */
async function buildFolderMentionSection(
  userId: string,
  folderId: string,
  title: string,
  budgetMs: number | undefined,
  writer: SummaryWriter | undefined,
): Promise<string> {
  try {
    const gate = await ensureFolderContextFresh(userId, folderId, {
      budgetMs,
      writer,
    });
    if (gate.status === "optedOut") {
      return `### ${title}\n(folder — its AI context is disabled by the user; only the name is available)`;
    }
    const capsule =
      gate.status === "none"
        ? null
        : await assembleFolderCapsule(userId, folderId);
    if (!capsule) {
      return `### ${title}\n(folder — no context is available yet: generation could not run${gate.reason ? ` (${gate.reason})` : ""}. Say so rather than guessing at its contents.)`;
    }
    const staleBanner =
      gate.status === "stale"
        ? `\n[NOTE: this folder's context could not be fully refreshed (${gate.reason ?? "budget"}) — parts may lag recent edits.]`
        : "";
    logger.info({
      layer: "ai",
      event: "ai_context:mention_gate",
      summary: `folder mention gated: ${gate.status}`,
      attrs: {
        folderId,
        status: gate.status,
        generationCalls: gate.generationCalls,
        refreshedNodes: gate.refreshedNodes,
        waitedMs: gate.waitedMs,
      },
    });
    return capsule.text + staleBanner;
  } catch (gateError) {
    logger.warn({
      layer: "ai",
      event: "ai_context:mention_gate_caught",
      summary: "folder mention gate failed — name-only fallback",
      error: gateError,
    });
    return `### ${title}\n(folder — context unavailable due to an internal error)`;
  }
}

async function resolveCharterReferenceContext(
  userId: string,
  references: CharterReference[],
  activePhaseReferences: CharterReference[],
  writer: SummaryWriter | undefined,
): Promise<{
  manifest: string;
  activeReferenceContentIds: string[];
}> {
  if (references.length === 0) {
    return { manifest: "", activeReferenceContentIds: [] };
  }

  // Databases resolve too (ITERATION-RUN-HARNESS-FIXES P1): a charter that
  // says "look at everything in [[Career Evidence Library]]" used to get
  // "not found in your notes" back — true of notes, false of the vault —
  // and the tools then refused the table. Now the manifest names the tool
  // and the id, and jurisdiction admits it (resolve.ts). Resolution is
  // shared with the MCP server (charters/references.ts); the phrasing
  // below is chat's.
  const links = await resolveCharterLinks(userId, references);
  const byTitle = new Map(links.map((link) => [link.title, link]));
  const activeTitles = new Set(
    activePhaseReferences.map((reference) => reference.targetTitle),
  );
  const activeReferenceContentIds = Array.from(
    new Set(
      links
        // Folders are capsule-consumed (below) and databases are
        // query_database-read — never read_content-read; keep both out of
        // the checkpoint gate's reference expectations.
        .filter(
          (link) =>
            !!link.id &&
            activeTitles.has(link.title) &&
            link.contentType !== "folder" &&
            link.contentType !== "data",
        )
        .map((link) => link.id!),
    ),
  );
  const lines = links.map((found) => {
    const title = found.title;
    if (!found.id) return `- [[${title}]] — not found in your notes or databases`;
    if (found.contentType === "data") {
      return `- [[${title}]] — DATABASE (query_database databaseId: ${found.id}; reachable in this charter's runs without a mention)`;
    }
    if (found.contentType === "folder") {
      // Folder refs behave like chat folder mentions (capsule-plan
      // follow-up): active-phase folders get their capsule injected below;
      // other phases' folders stay lazy behind the walk tool.
      return activeTitles.has(title)
        ? `- [[${title}]] — FOLDER (context capsule injected below)`
        : `- [[${title}]] — FOLDER (call read_folder_context with folderId: ${found.id} when the current phase needs it)`;
    }
    return found.kind === "sub-charter"
      ? `- [[${title}]] (read_content contentId: ${found.id}) — SUB-CHARTER: has its own standing rules/phases; follow its directives once read`
      : `- [[${title}]] (read_content contentId: ${found.id})`;
  });

  // Active-phase folder refs get the full mention treatment (gate +
  // capsule), capped so a link-heavy phase can't flood context. Same D5
  // ladder and 3s budget as the walk tool.
  const activeFolders = links
    .filter(
      (link) => !!link.id && link.contentType === "folder" && activeTitles.has(link.title),
    )
    .slice(0, 3);
  let folderCapsules = "";
  if (activeFolders.length > 0) {
    const sections = await Promise.all(
      activeFolders.map((folder) =>
        buildFolderMentionSection(userId, folder.id!, folder.title, 3000, writer),
      ),
    );
    folderCapsules =
      "\n\n**Referenced folder context:**\n\n" + sections.join("\n\n");
  }

  // `[[Database#Column]]` links name ONE column: give the model its header
  // and description up front (lib/domain/data/server/column-links.ts).
  // Picker-made links carry the column id; hand-typed ones resolve by name
  // within the database they name.
  const columnRefs = references.filter(
    (reference) => reference.column && byTitle.get(reference.targetTitle)?.contentType === "data",
  );
  const linkedColumns = columnRefs.length
    ? await describeLinkedColumns(
        userId,
        columnRefs.flatMap((reference) => (reference.column?.id ? [reference.column.id] : [])),
        columnRefs.flatMap((reference) =>
          reference.column && !reference.column.id
            ? [
                {
                  databaseId: byTitle.get(reference.targetTitle)!.id!,
                  databaseTitle: reference.targetTitle,
                  name: reference.column.name,
                },
              ]
            : [],
        ),
      )
    : "";

  return {
    manifest:
      "\n\n**Linked extensions** " +
      "(call read_content with the contentId below when the current phase needs one — not preloaded):\n" +
      lines.join("\n") +
      (linkedColumns ? `\n\n${linkedColumns}` : "") +
      folderCapsules,
    activeReferenceContentIds,
  };
}

export async function POST(request: Request) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      // A chat turn can change the garden, so only the app's own page sends one.
      const refused = foreignPostRefusal(request.headers);
      if (refused) {
        return Response.json(
          { success: false, error: { code: "FORBIDDEN", message: "Send messages from your garden." } },
          { status: refused },
        );
      }

      const session = await withSpan(
        { layer: "auth", name: "session" },
        { summary: "session lookup" },
        async () => requireAuth(),
      );

      const body = await request.json();

      // Column mentions (`@[Jobs#Status](column:<id>)`, the composer's Tab
      // drill) are not content ids: split them off BEFORE any lookup sees
      // them — every consumer below queries a @db.Uuid column, and a
      // non-UUID there throws instead of matching nothing.
      const columnMentionIds: string[] = [];
      if (Array.isArray(body.mentionedContentIds)) {
        body.mentionedContentIds = body.mentionedContentIds.filter((id: unknown) => {
          const columnId = typeof id === "string" ? parseColumnAnchor(id) : null;
          if (columnId) columnMentionIds.push(columnId);
          return !columnId;
        });
      }

      // AI SDK v6 sends messages as UIMessage[] with `parts` arrays
      // Cache volley (§10 round 3): the transcript is cut at the pending
      // approval step's start — the prefix the continuation will extend.
      const warmOnly = body.warmOnly === true;
      const messages: UIMessage[] = warmOnly
        ? trimToLastStepStart(body.messages ?? [])
        : (body.messages ?? []);
      // Only a real node binds the chat. Extension tabs ("reader:library",
      // "reader:scripture/<corpus>") have no ContentNode — their context
      // arrives as `viewedReader` instead — and every uuid filter downstream
      // (charters, mentions, associations, output placement) would throw on them.
      const contentId: string | undefined = isUuid(body.contentId) ? body.contentId : undefined;

      if (!Array.isArray(messages) || messages.length === 0) {
        return Response.json(
          {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "Messages array is required and must not be empty",
            },
          },
          { status: 400 }
        );
      }

      // Approval resumes can occur after a reload, when the transport's
      // in-memory turn snapshot is gone and its live fallback may have reset
      // to the default "chat" target. New turns bind placement to their user
      // message, so every continuation replays the target that STARTED the
      // turn. Legacy turns without the data part retain request-body behavior.
      const turnBoundOutputTarget =
        getLatestUserMessageOutputTarget(messages);

      // Load user's stored AI settings as defaults
      const userSettings = await getUserSettings(session.user.id);
      const aiSettings = userSettings.ai ?? {};
      // Workspace awareness (owner brief 2026-12-19). The workspace the user is in
      // rides the request; only a workspace an AI may see counts (a hidden one reads
      // as "none"). It feeds three things: a one-line prompt hint (only when there are
      // two or more workspaces to choose between), open_content's default workspace,
      // and, when the chat has no other target, the folder new notes land in.
      const rawActiveWorkspace = typeof body.activeWorkspaceId === "string" ? body.activeWorkspaceId.trim().toLowerCase() : "";
      let aiWorkspaces: Awaited<ReturnType<typeof loadAiWorkspaces>> = [];
      try {
        aiWorkspaces = await loadAiWorkspaces(session.user.id);
      } catch {
        // Awareness is an extra; a failed read must never cost the user their chat.
      }
      const activeAiWorkspace = aiWorkspaces.find((w) => w.id === rawActiveWorkspace) ?? null;
      const workspaceHint = workspacePromptHint(aiWorkspaces, activeAiWorkspace?.id ?? null);
      // Pinned bulk reads (AI-BULK-ROW-READING-PLAN §4.6) may hold twice
      // the user's approval threshold, newest first.
      const bulkReadPinnedAllowance =
        2 * effectiveBulkReadThreshold(aiSettings.bulkReadTokenThreshold);
      // Auto-pronounce: when on (default), the model is told to attach spoken
      // audio to non-English vocab cards by default. The proposal gate still
      // gates the actual TTS spend, so "default on" never auto-bills.
      const autoPronounceDefault = userSettings.flashcards?.autoPronounce !== false;

      // ── Playbook model routing — hoisted resolve (AI 3.4, S2a) ──────────
      // The playbook context block far below (~line 915+) parses the playbook
      // to build the system prompt AFTER the model is already chosen, so a
      // phase-declared model has no read site there. This hoisted, read-only
      // resolver derives the active phase's model directive BEFORE model
      // resolution. It is deliberately independent of (and runs a separate
      // fetch+parse from) the downstream context block — keeping that block
      // byte-for-byte unchanged makes the injection/checkpoint/reference
      // machinery provably behavior-identical. The small cost is a second
      // fetch+parse of the playbook note on attached-playbook turns.
      // Attach-mode + phase-index derivation MUST mirror the downstream block:
      //   - explicit `body.charterId` → progressive disclosure, clamped index
      //   - BOUND charter (the chat's content IS a charter) → same as explicit
      //   - rooted execution cue → all phases visible, active phase is phase 0
      // S2a wires the OUTPUT into nothing — the ladder consumes it in S2b.
      //
      // BOUND CHARTER = ATTACHED (owner directive 2026-09-11). A chat opened
      // ON a charter — the charter is the active content, this is its side
      // chat — used to be "ambient": a one-line awareness hint, no
      // activeCharter, so the quest machinery never engaged and "make the
      // database for this charter" became an orphan table (prod: Career
      // Hunt Charters). The binding IS the attachment now. Attachment is not
      // execution: standing rules + current phase load and the quest
      // machinery binds, but the model still runs only when asked. Resolved
      // ONCE here; the routing resolver and the context block both read it,
      // which keeps the two derivations mirrored as required.
      // `charterDetached` is the user having dismissed the chip in a chat that
      // is bound to this charter by virtue of being opened ON it. Without it
      // the dismissal could not be expressed: `charterId: null` already means
      // "nothing picked", which is what every fresh side chat sends and
      // exactly the case this binding exists to serve. Hiding the chip alone
      // would have been a lie — the model would still have been handed the
      // charter (owner report 2026-09-18).
      const charterDetached = body.charterDetached === true;
      // A charter the user @-MENTIONS is the charter (prod 6d0b0e30,
      // 2026-09-29: "fulfil the charter's instructions … @[Apply for a job]"
      // reached the model as a plain note — no charter context, no charter
      // reach, and the model read the charter with read_content). Only when
      // nothing else names one: the picker and the binding still win, and a
      // dismissed chip stays dismissed.
      const mentionedCharterId =
        typeof body.charterId !== "string"
          ? await firstCharterMention(session.user.id, body.mentionedContentIds)
          : null;
      const boundCharterId =
        !charterDetached &&
        typeof body.charterId !== "string" &&
        contentId &&
        (await isCharterNodeId(session.user.id, contentId))
          ? contentId
          : mentionedCharterId;
      const routingExplicitCharterId =
        typeof body.charterId === "string" ? body.charterId : boundCharterId;
      const routingRootedCharterId =
        !routingExplicitCharterId &&
        contentId &&
        requestsRootedCharterExecution(messages)
          ? contentId
          : null;
      let phaseModelResolution: PhaseModelResolution | null = null;
      let routingPlaybookTitle = "";
      let routingActivePhaseIndex = 0;
      // Pinned pick = ladder rung 1; the directive resolution below is
      // provably unused when pinned, so skip the fetch+parse entirely
      // (review fix — a pinned playbook conversation paid a DB round-trip
      // + full TipTap parse per turn just to discard the result).
      const modelPinned = body.modelPinned === true;
      // Agentic Browsing Phase 0: the client reports whether the browser
      // extension is reachable this turn; gates the client-executed read tool.
      const browserExtensionAvailable = body.browserExtensionAvailable === true;
      // Scribe (SCRIBE-PLAN P3/P9): the client says it is the Scribe surface;
      // the bound conversation's `kind` confirms it below (the flag alone
      // never grants the policy — a note chat cannot claim whole-tree reach).
      const scribeRequested = body.scribe === true;
      const launchedFromRaw = body.launchedFrom as { contentId?: unknown; title?: unknown } | null | undefined;
      const launchedFrom =
        launchedFromRaw &&
        typeof launchedFromRaw.contentId === "string" &&
        typeof launchedFromRaw.title === "string"
          ? { contentId: launchedFromRaw.contentId, title: launchedFromRaw.title }
          : undefined;
      // Agentic Browsing Phase 2b Slice 5c: co-browse is trust-gated to the side
      // panel (the client sends true only from the /embed/panel surface); gates
      // the client-executed co_browse_* tools.
      const coBrowseAvailable = body.coBrowseAvailable === true;
      // OCR-PASTE-PLAN D8: the client reports it can run local OCR (a browser
      // with Worker + WebAssembly). Gates the client-executed read_image_text,
      // so a headless caller is never offered a tool nothing would execute.
      const localOcrAvailable = body.localOcrAvailable === true;
      // AI-VIEW-SCREEN-PLAN D1: the app reports it can rasterize itself (a
      // browser outside the side panel). With coBrowseAvailable (the panel,
      // which captures the active web page) this gates view_screen.
      const appCaptureAvailable = body.appCaptureAvailable === true;
      // Agentic Browsing Phase 1: derive the active research run's page budget
      // from the conversation history — the propose_research_run result always
      // rides in body.messages, whereas a client body flag can't reliably reach
      // the auto-resume legs (they replay the user turn's snapshotted body).
      // Non-null = research mode → raises the step cap (budget-derived, P1-c) and
      // the server-read acquisition budget for this turn. Clamped so a client
      // can't request an unbounded run. Null outside a research run → default caps.
      const researchPageBudget = ((): number | null => {
        const msgs = (body as { messages?: unknown }).messages;
        if (!Array.isArray(msgs)) return null;
        let budget: number | null = null;
        for (const m of msgs) {
          const parts = (m as { parts?: unknown }).parts;
          if (!Array.isArray(parts)) continue;
          for (const part of parts) {
            const p = part as {
              type?: string;
              state?: string;
              output?: { ok?: boolean; pageBudget?: number };
            };
            if (
              p.type === "tool-propose_research_run" &&
              p.state === "output-available"
            ) {
              const b = p.output?.pageBudget;
              if (
                p.output?.ok &&
                typeof b === "number" &&
                Number.isFinite(b) &&
                b > 0
              ) {
                budget = Math.min(Math.floor(b), 40);
              }
            } else if (
              p.type === "tool-record_research_findings" &&
              p.state === "output-available"
            ) {
              budget = null; // run closed → back to default caps
            }
          }
        }
        return budget;
      })();
      // Per-item iteration (spec) — same shape as researchPageBudget: an active
      // iteration (approved propose_item_iteration, not yet closed by
      // record_iteration_findings) raises the step cap so the loop has room to
      // process ALL its items in the run. Without this the default 7/8-step cap
      // ends the turn after ~1 item, even though the client item budget allows N.
      // The approved run's declared DELIVERABLES and per-item step override
      // ride the same proposal result as its item budget (plan §6b): the
      // step cap is sized from them, and prepareStep reserves the turn's
      // last steps for them.
      let itemIterationDeliverables: string[] = [];
      let itemIterationStepsPerItem: number | undefined;
      let itemIterationBudget = ((): number | null => {
        const msgs = (body as { messages?: unknown }).messages;
        if (!Array.isArray(msgs)) return null;
        let budget: number | null = null;
        for (const m of msgs) {
          const parts = (m as { parts?: unknown }).parts;
          if (!Array.isArray(parts)) continue;
          for (const part of parts) {
            const p = part as {
              type?: string;
              state?: string;
              output?: {
                ok?: boolean;
                itemBudget?: number;
                deliverables?: unknown;
                stepsPerItem?: unknown;
              };
            };
            if (
              p.type === "tool-propose_item_iteration" &&
              p.state === "output-available"
            ) {
              const b = p.output?.itemBudget;
              // Honor a user-raised item cap (up to the schema ceiling) so the
              // server step-cap scales with the run they approved — a 40 clamp
              // here would silently guillotine a large run at ~item 40.
              if (p.output?.ok && typeof b === "number" && Number.isFinite(b) && b > 0) {
                budget = Math.min(Math.floor(b), 200);
                itemIterationDeliverables = Array.isArray(p.output.deliverables)
                  ? p.output.deliverables.filter((d): d is string => typeof d === "string")
                  : [];
                itemIterationStepsPerItem =
                  typeof p.output.stepsPerItem === "number" && Number.isFinite(p.output.stepsPerItem)
                    ? p.output.stepsPerItem
                    : undefined;
              }
            } else if (
              p.type === "tool-record_iteration_findings" &&
              p.state === "output-available"
            ) {
              budget = null; // run closed → back to default caps
              itemIterationDeliverables = [];
              itemIterationStepsPerItem = undefined;
            }
          }
        }
        return budget;
      })();
      const routingCharterId = modelPinned
        ? null
        : (routingExplicitCharterId ?? routingRootedCharterId);
      if (routingCharterId) {
        try {
          const routingNode = await prisma.contentNode.findFirst({
            where: {
              id: routingCharterId,
              ownerId: session.user.id,
              contentType: { in: ["note", "folder"] },
              deletedAt: null,
            },
            select: {
              title: true,
              notePayload: { select: { tiptapJson: true, metadata: true } },
            },
          });
          // Eligibility MUST mirror the downstream execution blocks (review
          // fix): explicit attach requires playbook metadata (downstream
          // checks it too), but rooted execution downstream runs ANY note
          // with a payload — requiring metadata here made rooted runs of
          // unmarked notes execute playbook machinery while their model
          // directives silently never routed.
          if (
            routingNode?.notePayload &&
            (routingRootedCharterId != null ||
              isCharterMetadata(routingNode.notePayload.metadata))
          ) {
            const routingParsed = parseCharter(
              routingNode.notePayload.tiptapJson as JSONContent,
            );
            if (routingParsed.phases.length > 0) {
              // The active phase is the client-derived index (count of
              // approved phase_checkpoints) for BOTH modes — smoke finding:
              // hardcoding 0 for rooted meant a `model:` directive on any
              // phase past the first NEVER routed during rooted "run this
              // playbook" execution, which is the primary flow. The index
              // advances only across checkpoint-bounded turns, so a playbook
              // must checkpoint between phases for the switch to land (a turn
              // is atomic — one model).
              routingActivePhaseIndex = Math.min(
                Math.max(
                  typeof body.activePhaseIndex === "number"
                    ? body.activePhaseIndex
                    : 0,
                  0,
                ),
                routingParsed.phases.length - 1,
              );
              routingPlaybookTitle = routingNode.title;
              phaseModelResolution = getPhaseModelDirective(
                routingParsed,
                routingActivePhaseIndex,
              );
            }
          }
        } catch (error) {
          // Non-fatal: routing degrades to the normal ladder on any error.
          logger.warn({
            layer: "ai",
            event: "chat:model_routing_resolve_failed",
            summary: "playbook model-routing resolve failed — normal ladder",
            error,
          });
        }
      }
      // Resolve provider and model — request overrides > user settings > defaults
      const providerId =
        body.providerId ?? aiSettings.providerId ?? "anthropic";
      const modelId =
        body.modelId ?? aiSettings.modelId ?? "claude-sonnet-3-5";
      const temperature =
        body.temperature ?? aiSettings.temperature ?? 0.7;
      // Requested output ceiling. null = no user ceiling — resolved to the
      // executed model's documented catalog maximum at middleware assembly,
      // once routing has picked the model. Stored 4096 is the legacy imposed
      // default (never a deliberate choice): normalize it to unset. A flat
      // 4096 cap silently truncated reasoning-heavy turns — finishReason
      // "length" with zero visible output (2026-08-08 DeepSeek run).
      const rawRequestedMaxTokens =
        body.maxTokens ?? aiSettings.maxTokens ?? null;
      const requestedMaxTokens =
        rawRequestedMaxTokens === 4096 ? null : rawRequestedMaxTokens;

      // Check if AI is enabled
      if (aiSettings.enabled === false) {
        return Response.json(
          {
            success: false,
            error: {
              code: "AI_DISABLED",
              message: "AI features are disabled in settings",
            },
          },
          { status: 403 }
        );
      }

      // ─── Model resolution — connection-first, with legacy fallback ───
      //
      // 1. If the body carries an explicit `connectionId` (new picker path),
      //    fetch that connection and route through it.
      // 2. Else look up a user connection whose presetId matches `providerId`
      //    (transition shim for the old picker until S4 lands the new one).
      // 3. Else consult the feature router for the "chat" feature's primary
      //    route (uses the registry default when nothing's configured).
      // 4. Else fall through to the legacy resolver — which will throw
      //    BYOKRequiredError if no key is available.
      const explicitConnectionId =
        typeof body.connectionId === "string" ? body.connectionId : null;

      // Scribe's included levels run on Thinketh's key. The database decides
      // who gets it: only the caller's own Scribe session, never the
      // request's say-so. Anything else takes the normal ladder below.
      const includedRequest = scribeRequested ? scribeIncludedModel(body.scribeRung) : null;
      const includedTurn =
        includedRequest &&
        typeof body.conversationId === "string" &&
        (await prisma.conversation.findFirst({
          where: {
            ...OWNER_CONVERSATION,
            id: body.conversationId,
            ownerId: session.user.id,
            deletedAt: null,
            kind: "scribe",
          },
          select: { id: true },
        }))
          ? includedRequest
          : null;
      // Folder summaries written during an included turn are Thinketh's cost
      // too, never the user's connection (D13).
      const summaryWriter = includedTurn ? await scribeSummaryWriter() : undefined;
      if (includedTurn && !includedTurn.apiKey) {
        return Response.json(
          {
            success: false,
            error: {
              code: "SCRIBE_UNAVAILABLE",
              message: "Scribe isn't set up on this server yet.",
            },
          },
          { status: 503 },
        );
      }

      let activeConnection: ConnectionWithKey | null = null;
      let activeModelId: string = modelId;
      // "playbook-phase"/"playbook" added in AI 3.4 (review fix): logging
      // playbook routes as "feature-route" made sanctioned playbook
      // overrides indistinguishable from the banned silent-substitution
      // class in the very telemetry the straight-faced-routing decision
      // audits.
      let resolveSource:
        | "explicit"
        | "preset-match"
        | "feature-route"
        | "playbook-phase"
        | "playbook"
        | "scribe-included"
        | "legacy" = "legacy";

      // The user's full Connection list — shared by playbook routing (S2b),
      // preset-match, and namespaced-model-match below, so we only fetch once.
      const userConns: ConnectionView[] = await listConnections(session.user.id);

      // ── Playbook model-routing ladder (AI 3.4, S2b) ──────────────────────
      // Precedence: a PINNED user pick wins (rung 1 — the explicit path
      // below); otherwise the active phase's model directive selects the
      // model HERE, ahead of the provider/model the engine echoes in every
      // baseline body. `modelPinned` is what distinguishes a real user choice
      // from that carried default. A directive that can't resolve emits a
      // visible fall-through notice and drops to the normal ladder — never a
      // silent vendor swap (owner: "prevention is king").
      // (modelPinned is hoisted above the S2a resolver so a pinned turn
      // skips the playbook fetch entirely.)
      let modelRouteSource: ModelRouteSource = "default";
      let playbookRouteApplied = false;
      const modelRouteNotices: string[] = [];
      if (!includedTurn && !modelPinned && phaseModelResolution) {
        const applied = await resolveCharterModelRoute(
          session.user.id,
          phaseModelResolution.directive,
          userConns,
        );
        if (applied) {
          activeConnection = applied.connection;
          activeModelId = applied.modelId;
          resolveSource = phaseModelResolution.source;
          modelRouteSource = phaseModelResolution.source;
          playbookRouteApplied = true;
        } else {
          modelRouteNotices.push(
            describeUnresolvedDirective(phaseModelResolution.directive),
          );
        }
      }

      // Rung 1: a pinned/explicit connection pick. Skipped when a playbook
      // directive already resolved (not pinned) so the phase model wins.
      if (!includedTurn && !playbookRouteApplied && explicitConnectionId) {
        try {
          activeConnection = await getConnectionWithKey(
            session.user.id,
            explicitConnectionId,
          );
          resolveSource = "explicit";
        } catch (e) {
          if (!(e instanceof ConnectionNotFoundError)) throw e;
        }
      }

      if (!includedTurn && !activeConnection) {
        // Transition shim: pick the first user connection whose presetId
        // matches the legacy providerId from the body.
        const presetMatch: ConnectionView | undefined = userConns.find(
          (c) => c.presetId === providerId,
        );
        if (presetMatch) {
          activeConnection = await getConnectionWithKey(
            session.user.id,
            presetMatch.id,
          );
          // Try to find an upstream model id matching the canonical id
          // the legacy picker sent. If not found, send the canonical id
          // as-is and let the upstream reject if invalid.
          const matchedModel = activeConnection.models.find(
            (m) => m.id === modelId,
          );
          if (matchedModel) activeModelId = matchedModel.id;
          resolveSource = "preset-match";
        }
      }

      if (!includedTurn && !activeConnection) {
        // Namespaced-model match: gateway Connections (Vercel AI Gateway,
        // OpenRouter, etc.) carry models as `providerId/modelId` strings
        // — so a Vercel Gateway with `anthropic/claude-sonnet-4` in its
        // models list should serve the picker's "claude-sonnet-4" pick.
        // Without this step the resolver falls through to legacy and
        // throws BYOK_REQUIRED even though the user *did* set up a
        // satisfying Connection. Mirrors the client's `isModelAvailable`.
        const namespaced = `${providerId}/${modelId}`;
        const modelMatch = userConns.find((c) =>
          c.models.some((m) => m.id === namespaced),
        );
        if (modelMatch) {
          activeConnection = await getConnectionWithKey(
            session.user.id,
            modelMatch.id,
          );
          activeModelId = namespaced;
          resolveSource = "preset-match";
        }
      }

      // Straight-faced routing (owner decision 2026-07-17): an EXPLICIT
      // model selection is a contract. If no connection serves it, we say
      // so — we do NOT silently substitute another vendor (the old
      // "transition shim" behavior ran gpt-4o under a Sonnet label,
      // misattributing spend, swapping tools, and surfacing rate-limit
      // errors from a provider the user never picked). The feature-route
      // fallback survives ONLY for surfaces that sent no explicit choice.
      const explicitSelection =
        typeof body.providerId === "string" || typeof body.modelId === "string";

      if (
        !includedTurn &&
        !activeConnection &&
        explicitSelection &&
        typeof body.apiKey !== "string"
      ) {
        // Legacy resolver can still serve the selection when the env-level
        // gateway is configured; otherwise this selection is unservable.
        if (!isGatewayEnabled()) {
          const providerLabel =
            PROVIDER_CATALOG.find((p) => p.id === providerId)?.name ??
            providerId;
          return Response.json(
            {
              success: false,
              error: {
                code: "MODEL_UNAVAILABLE",
                message:
                  `No connection serves ${providerLabel} · ${modelId}. ` +
                  `Add a ${providerLabel} API key in Settings → AI → Connections, ` +
                  `add a gateway connection that lists ${providerId}/${modelId}, ` +
                  `or pick one of the available (non-greyed) models.`,
              },
            },
            { status: 422 },
          );
        }
      }

      if (!includedTurn && !activeConnection && !explicitSelection) {
        // No explicit pick — the feature router's primary is a genuine
        // default, not a substitution.
        const primary = await resolvePrimaryRoute(session.user.id, "chat");
        if (primary) {
          activeConnection = primary.connection;
          activeModelId = primary.modelId;
          resolveSource = "feature-route";
        }
      }

      if (includedTurn) {
        activeModelId = includedTurn.modelId;
        resolveSource = "scribe-included";
      }

      // Finalize the route source for the inline switch line (AI 3.4). A
      // playbook directive already set it; otherwise a pinned pick reads as
      // "by you", everything else is the conversation's default (no divider).
      if (!playbookRouteApplied) {
        modelRouteSource = modelPinned ? "user" : "default";
      }

      // ── Executed vendor identity (AI 3.4 review fix) ────────────────────
      // ONE derivation of "which vendor actually executes this turn", fed to
      // the stamp, spans, attachment policy, audio capability, reasoning
      // provider-options, and persistence. The body-derived `providerId` is
      // the REQUESTED vendor; when a playbook (or feature route) resolves a
      // different connection, the two diverge — deriving per-consumer was
      // exactly the announced-vs-executed divergence class this feature
      // exists to prevent. Namespaced ids ("vendor/model") name the vendor
      // in the prefix; direct connections name it in presetId; the legacy
      // no-connection path keeps the body value.
      const executedVendorId = includedTurn
        ? SCRIBE_INCLUDED_PROVIDER_ID
        : activeConnection
        ? activeModelId.includes("/")
          ? activeModelId.split("/")[0]
          : activeConnection.presetId ?? providerId
        : providerId;
      const executedBareModelId = activeModelId.includes("/")
        ? activeModelId.slice(activeModelId.indexOf("/") + 1)
        : activeModelId;

      // The turn's resolved route — emitted to the client via
      // messageMetadata below and persisted with the message. NOTE: this is
      // a per-turn record of what ran, not a replay contract — continuations
      // re-resolve from turn-start inputs (charterId + activePhaseIndex via
      // the transport's turn snapshot); a stamped-part replay rung is a
      // documented followup in the plan doc.
      const resolvedModelRoute: ResolvedModelRoute = {
        providerId: executedVendorId,
        modelId: activeModelId,
        connectionId: activeConnection?.id,
        source: modelRouteSource,
        ...(includedTurn && { included: true }),
        ...(playbookRouteApplied && routingPlaybookTitle
          ? {
              playbookTitle: routingPlaybookTitle,
              phaseIndex: routingActivePhaseIndex,
            }
          : {}),
      };

      // BYOK now flows exclusively through Connections (each carries its
      // own encrypted key). Request-body `apiKey` remains supported for
      // explicit one-off overrides; legacy AIProviderKey lookups removed.
      const apiKey: string | undefined = body.apiKey;

      const transport: "direct" | "gateway" =
        resolveSource === "legacy" && !apiKey && isGatewayEnabled()
          ? "gateway"
          : "direct";

      // Constrained-temperature models (v3.1 R4): Kimi's thinking line
      // accepts only 1; OpenAI's o-series and gpt-6 family reject the
      // parameter outright (`undefined` = not sent). Resolved before it
      // reaches the middleware; unknown models that refuse are caught by
      // unsupportedParameterMiddleware below.
      const effectiveTemperature = resolveModelTemperature(
        activeModelId,
        temperature,
      );

      // Output ceiling actually sent: the user's explicit setting, else the
      // executed model's documented maximum from the catalog. Never omitted
      // for known models — providers substitute their own (often low)
      // defaults when max_tokens is absent. Unknown models fall through to
      // the provider default.
      const maxTokens =
        requestedMaxTokens ??
        getModelMeta(executedBareModelId)?.model.maxOutput;
      // Ceiling provenance — persisted per segment (self-describing turns),
      // so a truncated turn records WHICH ceiling cut it off.
      const maxTokensSource: MaxTokensSource =
        requestedMaxTokens != null
          ? "user"
          : maxTokens != null
            ? "catalog"
            : "provider-default";

      const wrappedModel = await withSpan(
        { layer: "ai", name: "resolve_model" },
        {
          attrs: {
            provider: executedVendorId,
            requested_provider: providerId,
            model: activeModelId,
            byok: !includedTurn && (activeConnection !== null || apiKey !== undefined),
            transport,
            resolve_source: resolveSource,
            model_route_source: modelRouteSource,
            connection_id: activeConnection?.id ?? null,
            connection_kind: activeConnection?.kind ?? null,
          },
          summary: `${executedVendorId}:${activeModelId} via ${resolveSource}`,
        },
        async () => {
          const model = includedTurn
            ? await scribeIncludedLanguageModel(includedTurn)
            : activeConnection
            ? await resolveChatModelFromConnection(
                activeConnection,
                activeModelId,
              )
            : await resolveChatModel({
                providerId,
                modelId: activeModelId,
                apiKey,
              });
          return applyMiddleware(model, [
            // Innermost (wraps the raw provider model): when a model
            // rejects a parameter by name, retry once without it and
            // remember — the maintained constraint list is always one
            // release behind (prod 2026-09-29, gpt-6-astra vs temperature).
            unsupportedParameterMiddleware(),
            defaultSettingsMiddleware({
              temperature: effectiveTemperature,
              maxTokens,
            }),
            rateLimitRetryMiddleware(),
          ]);
        },
      );

      // When the bound content is itself a chat node, it is NOT an
      // editable document — skip editor tools + the "you are viewing a
      // document" context so the model doesn't try to "read" the chat as
      // a document (which confuses it and ignores actual attachments).
      let isChatContent = false;
      // Open workflow (AI v3 core S6): when the open content is a Trellis
      // workflow, the chat's DEFAULT subject is THAT workflow (owner rule,
      // 2026-07-18 — "chats serve their location" applied to workflows).
      // The system prompt states the default; get_workflow/update_workflow/
      // run_workflow resolve to it when called with no arguments.
      let openWorkflowTitle: string | undefined;
      let openContentLocationId: string | undefined;
      // The content this chat is rooted in (title + type), for the "you can
      // see what I have open" context section — so the model resolves "this
      // file / the current note / this playbook" to the chat's own subject
      // without the user re-naming it.
      let rootedContentTitle: string | undefined;
      let rootedContentType: string | undefined;
      if (contentId) {
        const node = await prisma.contentNode.findFirst({
          where: { id: contentId, ownerId: session.user.id },
          select: { contentType: true, title: true, parentId: true },
        });
        isChatContent = node?.contentType === "chat";
        rootedContentTitle = node?.title ?? undefined;
        rootedContentType = node?.contentType ?? undefined;
        if (node?.contentType === "workflow") openWorkflowTitle = node.title;
        // Location inference fallback (v3 ship fix, 2026-07-18): "chats
        // serve their location" must hold for sidebar chats too — they
        // have no archived chat node for the inference below, which left
        // their tools untargeted (files landed at the vault root). A
        // folder is its own location; anything else locates to its parent.
        openContentLocationId =
          node?.contentType === "folder"
            ? contentId
            : (node?.parentId ?? undefined);
      }
      // Workflows are not documents: keep document-editor tools (and the
      // "you are viewing a document" prompt section) off when one is open —
      // apply_diff/read_first_chunk operate on NotePayload and would only
      // confuse the model. ctx.contentId still carries the open workflow id
      // for the workflow tools' open-target resolution.
      const editableContentId =
        contentId && !isChatContent && !openWorkflowTitle
          ? contentId
          : undefined;

      // Create tools bound to the authenticated user, then filter by
      // per-tool `enabled` in settings. Tools default to enabled; only
      // `enabled === false` entries are dropped. If the result is empty
      // we pass `undefined` so streamText knows there are no tools at all.
      // Collect image/audio attachments for propose_cards_from_media to package
      // as card fronts. Scope to the MOST RECENT user message that carries media
      // — NOT the whole conversation. The model indexes "the media I was just
      // given" (0..n) per turn; collecting every attachment across the chat
      // would offset those indices and pull the wrong (earlier) clips. We walk
      // backwards and take the first user message that has media parts.
      const attachedMedia: Array<{
        url: string;
        mediaType: string;
        contentNodeId?: string;
        filename?: string;
      }> = [];
      for (let mi = messages.length - 1; mi >= 0; mi--) {
        const m = messages[mi];
        if (m.role !== "user" || !Array.isArray(m.parts)) continue;
        const mediaParts = (m.parts as Array<Record<string, unknown>>).filter(
          (part) =>
            part?.type === "file" &&
            typeof part.url === "string" &&
            typeof part.mediaType === "string" &&
            ((part.mediaType as string).startsWith("image/") ||
              (part.mediaType as string).startsWith("audio/")),
        );
        if (mediaParts.length === 0) continue;
        for (const part of mediaParts) {
          const app = (
            part.providerMetadata as { app?: { contentNodeId?: string } } | undefined
          )?.app;
          attachedMedia.push({
            url: part.url as string,
            mediaType: part.mediaType as string,
            contentNodeId: app?.contentNodeId,
            filename: typeof part.filename === "string" ? part.filename : undefined,
          });
        }
        break; // only the most recent batch of attachments
      }

      // Bound Conversation entity (sidebar multi-conv / full-page chat).
      // Hoisted above toolCtx (AI v3 core S3) so tools can associate the
      // content they touch; the mention/tool-call interceptors below reuse it.
      const conversationIdForAssoc: string | null =
        typeof body.conversationId === "string" ? body.conversationId : null;

      // Resumable streams (AI 3.3): when on, this turn's SSE output is
      // teed into Redis (see consumeSseStream below) so a reload or a
      // second tab can re-attach mid-generation via GET. The gate is the
      // feature's core correctness property: off or unconfigured MUST be
      // byte-for-byte today's behavior with zero Redis traffic, and only
      // conversation-bound turns are resumable (transient chats have no
      // stable key to reconnect by).
      const resumableStreamId =
        isResumableConfigured() &&
        aiSettings.resumableStreams !== false &&
        conversationIdForAssoc
          ? crypto.randomUUID()
          : null;

      // The conversation's target folder (umbrella decision #7) rides into
      // tool context: read_page files page nodes there; document tools
      // default their destination to it.
      let targetFolderId: string | undefined;
      let archivedChatNodeId: string | undefined;
      let conversationKind: "note_chat" | "scribe" = "note_chat";
      if (conversationIdForAssoc) {
        const conv = await prisma.conversation.findFirst({
          where: { ...OWNER_CONVERSATION,
            id: conversationIdForAssoc,
            ownerId: session.user.id,
            deletedAt: null,
          },
          select: {
            kind: true,
            targetFolderId: true,
            // Location inference: chats serve their location — the chat
            // node's parent folder is the target unless explicitly set.
            archivedToContentNode: { select: { id: true, parentId: true } },
          },
        });
        targetFolderId =
          conv?.targetFolderId ??
          conv?.archivedToContentNode?.parentId ??
          undefined;
        archivedChatNodeId = conv?.archivedToContentNode?.id;
        if (conv?.kind === "scribe") conversationKind = "scribe";
      }
      // A Scribe turn is a Scribe SESSION (kind) — the body flag is advisory
      // and only honored when the conversation agrees. The whole-tree read
      // scope and the tool allowlist (lib/domain/ai/scribe/policy.ts) hang
      // off this one boolean.
      const isScribeTurn = conversationKind === "scribe" && scribeRequested;
      let scribeToolContext: ScribeToolContext | undefined;
      let scribeLedgerText = "";
      if (isScribeTurn && conversationIdForAssoc) {
        const ledger = await readScribeLedger(session.user.id);
        const lastUserMessage = [...messages].reverse().find((m) => m.role === "user");
        const intentText = (lastUserMessage?.parts ?? [])
          .map((p) => ((p as { type?: string; text?: string }).type === "text" ? (p as { text?: string }).text ?? "" : ""))
          .join(" ")
          .trim()
          .slice(0, 280);
        const sessionId = conversationIdForAssoc;
        scribeLedgerText = renderLedgerForPrompt(ledger);
        scribeToolContext = {
          sessionId,
          intentText,
          ledger,
          launchedFrom,
          record: (entry) =>
            recordScribeLedger(session.user.id, { ...entry, at: Date.now(), sessionId }),
        };
      }
      // Final fallback: the open content's folder (sidebar chats and
      // transient chats have no chat node to infer from).
      if (!targetFolderId) targetFolderId = openContentLocationId;
      // Last, and only when nothing else named a place: a workspace scoped to a
      // folder is where the user is working, so that is the unsurprising default.
      if (!targetFolderId && activeAiWorkspace?.viewRootId) targetFolderId = activeAiWorkspace.viewRootId;

      // WS6 (robust materialization): a sidebar chat rooted in content must
      // exist as a referenced ContentNode under that content — both so it
      // appears nested in the tree and so its outputs can nest under it. The
      // client's transient-promotion POST only covers freshly-created chats;
      // doing it here too (idempotent — ensureConversationContentNode reuses
      // an existing node) covers every path: reopened chats, chats created
      // before WS6, the browser side panel, etc. Non-fatal.
      if (
        conversationIdForAssoc &&
        !isChatContent &&
        contentId &&
        !archivedChatNodeId
      ) {
        try {
          archivedChatNodeId = await ensureConversationContentNode(
            session.user.id,
            conversationIdForAssoc,
            { ownerContentId: contentId },
          );
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "chat:materialize_failed",
            summary: "side-chat node materialization failed — continuing",
            error,
          });
        }
      }

      // Output ownership (Chat Outputs & References plan, WS3): the chat
      // that can own referenced output by default — a full-page chat is
      // itself; a sidebar chat is its (now eagerly materialized, WS6)
      // archived ContentNode. Undefined for a transient/unsaved sidebar chat
      // — output tools fall back to their folder-only default there.
      const chatNodeId: string | undefined = isChatContent
        ? contentId
        : archivedChatNodeId;
      // The content this chat was started FROM (side chats only) — used by the
      // "next to this chat" output-target mode.
      const originContentId: string | undefined = isChatContent
        ? undefined
        : contentId;

      // Output-target chip (WS7): the user's per-turn choice of where NEW
      // content lands by default. `chat` (owner = the chat, WS3 default),
      // `nextToChat` (owner = origin content — a sibling of the chat under it),
      // or `folder` (a chosen folder, as a plain primary node). Only the
      // default when the user doesn't tell the bot otherwise — an explicit
      // destination the bot resolves from the request always wins downstream.
      let outputOwnerId: string | undefined = chatNodeId;
      let outputParentOverride: string | undefined;
      const outputTarget =
        turnBoundOutputTarget ??
        parseOutputTarget(body.outputTarget) ??
        DEFAULT_OUTPUT_TARGET;
      if (outputTarget.mode === "underContent") {
        // Referenced under the rooted content (a child of it, sibling of
        // the chat).
        outputOwnerId = originContentId ?? chatNodeId;
      } else if (outputTarget.mode === "besideContent") {
        // Primary in the rooted content's folder (next to it).
        outputOwnerId = undefined;
        outputParentOverride = openContentLocationId;
      } else if (outputTarget.mode === "folder") {
        outputOwnerId = undefined;
        const selectedOutputFolder = await prisma.contentNode.findFirst({
          where: {
            id: outputTarget.folderId,
            ownerId: session.user.id,
            contentType: "folder",
            deletedAt: null,
          },
          select: { id: true },
        });
        outputParentOverride = selectedOutputFolder?.id;
      }
      // mode "chat" → keep the chat-owner default.

      // ── P4b: durable budget fallback + parity (quests) ────────────────
      // The history-derived budget above dies with the transcript: after
      // conversation compaction the proposal part is gone and the step cap
      // collapses mid-run. The quest's questInfo (stamped in the run note's
      // metadata at approval) survives anything the transcript can lose —
      // derive from it when history yields nothing, and when BOTH exist,
      // assert parity (mismatch = a derivation bug, logged loudly).
      {
        let latestRunKey: string | null = null;
        const msgs = (body as { messages?: unknown }).messages;
        if (Array.isArray(msgs)) {
          for (const m of msgs) {
            const parts = (m as { parts?: unknown }).parts;
            if (!Array.isArray(parts)) continue;
            for (const part of parts) {
              const p = part as {
                type?: string;
                input?: { ledgerRunKey?: unknown };
                output?: { ledgerRunKey?: unknown };
              };
              const key =
                (typeof p.input?.ledgerRunKey === "string" && p.input.ledgerRunKey) ||
                (typeof p.output?.ledgerRunKey === "string" && p.output.ledgerRunKey) ||
                null;
              if (key && p.type?.startsWith("tool-")) latestRunKey = key;
            }
          }
        }
        if (latestRunKey) {
          try {
            const runState = await readRunLedgerCaptureConfig(
              session.user.id,
              targetFolderId ?? null,
              { ownerContentId: outputOwnerId, runKey: latestRunKey },
            );
            const quest = parseQuestInfo(runState?.questInfo);
            if (quest && !quest.sittingClosed) {
              if (itemIterationBudget == null) {
                itemIterationBudget = Math.min(quest.itemBudget, 200);
                logger.info({
                  layer: "ai",
                  event: "quests:budget_fallback",
                  summary: "item budget restored from quest metadata (history lacked it)",
                  attrs: { runKey: latestRunKey, budget: itemIterationBudget },
                });
              } else if (itemIterationBudget !== Math.min(quest.itemBudget, 200)) {
                logger.warn({
                  layer: "ai",
                  event: "quests:parity_mismatch",
                  summary: "history-derived and quest-derived item budgets disagree",
                  attrs: {
                    fromHistory: itemIterationBudget,
                    fromQuest: quest.itemBudget,
                    runKey: latestRunKey,
                  },
                });
              }
            }
          } catch {
            // Fallback is best-effort — history remains the primary source.
          }
        }
      }

      // Per-request token accumulator (v3.1 R5): onStepFinish adds each
      // step's usage; phase_checkpoint stamps the running total into the
      // Run Ledger. Input/output split added by cost metering so ledger
      // stamps can carry a $ estimate (totals alone can't be priced).
      const runTokenCounter = {
        total: 0,
        input: 0,
        output: 0,
        cachedInput: 0,
        maxStepInput: 0,
        maxStepCachedInput: 0,
      };
      // Captured from the streamText call below so the prefix diagnostic in
      // prepareStep can fingerprint what the provider actually sees.
      let systemPromptForDiag = "";
      // Turn-cumulative usage (BACKLOG 2026-09-04): an approval continuation
      // is a NEW request whose accumulator starts at zero, but the turn's
      // earlier segments ride back in on the trailing assistant message's
      // metadata. Summing them lets sitting/ledger stamps report the TURN —
      // the first production sitting stamped 25.8k of an actual 698.9k
      // (final segment only, ~27x under).
      const priorTurnUsage = { total: 0, input: 0, output: 0, cachedInput: 0 };
      {
        const last = messages[messages.length - 1] as
          | {
              role?: string;
              metadata?: { segments?: Array<{ usage?: Record<string, unknown> }> };
            }
          | undefined;
        if (last?.role === "assistant") {
          const num = (v: unknown) =>
            typeof v === "number" && Number.isFinite(v) ? v : 0;
          for (const seg of last.metadata?.segments ?? []) {
            const u = (seg?.usage ?? {}) as Record<string, unknown>;
            priorTurnUsage.total += num(u.totalTokens);
            priorTurnUsage.input += num(u.inputTokens);
            priorTurnUsage.output += num(u.outputTokens);
            priorTurnUsage.cachedInput += num(u.cachedInputTokens);
          }
        }
      }
      // Per-request step tracker (self-describing turns): onStepFinish counts
      // steps and records bounded summaries; messageMetadata stamps them into
      // the turn's segment record so the persisted row can say how close the
      // request came to its stopWhen ceiling.
      const stepsTracker = {
        used: 0,
        truncated: 0,
        summaries: [] as TurnStepSummary[],
        /** Set by prepareStep when the final step was forced text-only (D1). */
        finalStepReserved: false,
        /** Steps prepareStep narrowed to the run's deliverable tail (plan §6b). */
        tailReservedSteps: 0,
      };
      // Playbook validation happens below, after the tool registry is built.
      // Tool closures retain this array reference, so trusted directives
      // pushed before streamText begins are available at execution time.
      const charterOutputDirectives: CharterOutputDirective[] = [];
      // Provider-neutral checkpoint proof is configured after the selected
      // playbook is parsed below. Tool closures retain this request-scoped
      // object and consult its live state before surfacing approval.
      const phaseCheckpointGate = createPhaseCheckpointGate();
      const toolCtx = {
        // Addresses this conversation may request without a card. Built from
        // what the person sent, before anything is added to their messages.
        addresses: createAddressBook(body.messages ?? []),
        userId: session.user.id,
        summaryWriter,
        // Scribe (SCRIBE-PLAN P3): the session, intent, ledger, recorder —
        // and whole-tree read scope. Undefined on every note chat.
        scribe: scribeToolContext,
        scope: isScribeTurn ? ("whole-tree" as const) : undefined,
        runTokens: runTokenCounter,
        priorTurnUsage,
        // Filled in AFTER playbook resolution below (tools close over this
        // object, so a later property assignment is visible at execute time).
        activeCharter: undefined as { contentId: string; title: string } | undefined,
        // Per-tool approvals (§10 round 6c): the tools the user set to run
        // without a card, and whether the charter's current phase is its
        // last (set below).
        autoApprovedTools: autoApprovedToolsFrom(
          (aiSettings as { toolConfig?: unknown }).toolConfig,
        ),
        charterFinalPhase: false,
        // Set after tool filtering below (read_content reads it at execute time).
        imageTextReadable: false,
        imageViewable: false,
        // Executed model identity (cost metering): lets ledger stamps
        // price the run's tokens. Bare id + vendor, post-resolution.
        executedModel: {
          modelId: executedBareModelId,
          vendorId: executedVendorId,
        },
        // Editor tools read this as "the document being edited"; workflow
        // tools read it as "the open workflow" (they verify contentType
        // themselves). editableContentId is deliberately undefined when a
        // workflow is open, so thread the raw contentId through for it.
        contentId: editableContentId ?? (openWorkflowTitle ? contentId : undefined),
        // The raw binding, un-scoped — database tools' implicit jurisdiction.
        boundContentId: contentId,
        conversationId: conversationIdForAssoc ?? undefined,
        targetFolderId,
        // When the user is viewing this conversation in full-page mode the
        // chat IS the open content. Pass that through so create_note can
        // default the new note's parent folder to the chat's own parent.
        chatContentId: isChatContent ? contentId : undefined,
        outputOwnerId,
        outputParentOverride,
        // Per-artifact symbolic overrides. The preset above still governs
        // omitted placement, while tools can safely honor instructions such
        // as "put this specific document under the chat" without asking the
        // model to invent or discover internal ContentNode UUIDs.
        outputChatOwnerId: chatNodeId,
        outputContentOwnerId: originContentId,
        outputContentParentId: originContentId
          ? openContentLocationId ?? null
          : undefined,
        charterOutputDirectives,
        phaseCheckpointGate,
        attachedMedia,
        // Agentic Browsing Phase 1: raises the server-read acquisition budget
        // for a research turn (undefined outside a research run → default cap).
        researchPageBudget: researchPageBudget ?? undefined,
      };
      // Can the EXECUTED model see? The connection's own model row carries
      // capabilities the user or the fetcher saved; the bare id alone misses
      // those (AI-VIEW-SCREEN-PLAN D2).
      const visionCapable = effectiveCapabilities(
        activeConnection?.models.find((m) => m.id === activeModelId) ?? { id: activeModelId },
      ).has("vision");
      const allTools = {
        ...createBaseTools(toolCtx),
        ...createFlashcardTools(toolCtx),
        // Trellis workflow mastery (AI v3 core S6, umbrella B1/B2).
        ...createWorkflowTools(toolCtx),
        // Databases (plan Phase 6): read paged + bounded, write append-only;
        // jurisdiction is the conversation's associations, checked in-tool.
        ...createDataTools(toolCtx),
        // Scholarly papers (research reader): the Research tab's search,
        // full text, connections and save, through the same service.
        ...createPaperTools(toolCtx),
        // Workspaces: which exist, open content in one, keep descriptions current.
        // open_content is absent when the user turned AI opening off.
        ...createWorkspaceTools({
          userId: session.user.id,
          activeWorkspaceId: activeAiWorkspace?.id ?? null,
          openMode: resolveAiOpen(userSettings.links?.aiOpen),
        }),
        // Organizing: finding clutter (read-only). Moving things joins it later, each behind approval.
        ...createOrganizingTools({ userId: session.user.id }),
        // Published-site themes: the MCP theme operations; publishing asks first.
        ...createSiteThemeTools({
          userId: session.user.id,
          origin: new URL(request.url).origin,
          vision: visionCapable,
        }),
        ...(editableContentId ? createEditorTools(toolCtx) : {}),
        // Agentic Browsing Phase 0: a CLIENT-executed read tool (no server
        // `execute`) — registered only when the client reports the browser
        // extension is reachable, so the model can't call it otherwise.
        ...(browserExtensionAvailable
          ? {
              [READ_PAGE_HEADLESS_OR_BROWSER]: readPageInBrowserTool,
              // Agentic Browsing Phase 2a — read-completion launcher (visible
              // tab). Also client-executed; the extension gates the actual open
              // on the user's "open a tab to read blocked pages" setting, so a
              // disabled launcher returns a relayable CTA, never opens a tab.
              [OPEN_TAB_AND_READ]: openTabAndReadTool,
            }
          : {}),
        // Agentic Browsing Phase 2b Slice 5c: CLIENT-executed co-browse tools (no
        // server `execute`). Registered only when the chat is in the trust-gated
        // side panel with the extension present; the engine's onToolCall drives
        // the chrome.debugger interaction engine via the panel bridge.
        ...(coBrowseAvailable
          ? {
              [CO_BROWSE_OPEN]: coBrowseOpenTool,
              [CO_BROWSE_ACT]: coBrowseActTool,
              // R1: read the tab the user is already on (content-script capture,
              // no new tab / no re-fetch) — distinct from read_page and co_browse_open.
              [READ_CURRENT_PAGE]: readCurrentPageTool,
              // Per-item iteration spec, Enumeration sources: the user's open
              // tabs (lean title+URL; explicit-ask-gated by description).
              [LIST_TABS]: listTabsTool,
            }
          : {}),
        // OCR-PASTE-PLAN D8: CLIENT-executed (no server `execute`). The engine's
        // onToolCall downloads the image and reads its text on the user's device.
        ...(localOcrAvailable
          ? {
              [READ_IMAGE_TEXT]: readImageTextTool,
            }
          : {}),
        // AI-VIEW-SCREEN-PLAN D1/D2: CLIENT-executed. Only where something can
        // capture (the panel → the active page; the app → itself), and only
        // for a model that can SEE — a text-only model offered a screenshot
        // would "look" and invent what it saw.
        ...((coBrowseAvailable || appCaptureAvailable) && visionCapable
          ? {
              [VIEW_SCREEN]: viewScreenTool,
            }
          : {}),
        // AI-VIEW-SCREEN-PLAN D14: SERVER-executed — a vision model sees an
        // image file itself (OCR's words remain the text-only fallback).
        ...(visionCapable ? { [VIEW_IMAGE]: createViewImageTool(toolCtx) } : {}),
      };
      const toolConfig = (aiSettings as { toolConfig?: Record<
        string,
        { enabled?: boolean }
      > }).toolConfig ?? {};
      // Rename compatibility. toolConfig is keyed by tool id and defaults to
      // ENABLED, so a user who had deliberately switched a tool OFF would have
      // it silently switched back on under its new name. Carry every legacy
      // entry forward when the new key is unset; the settings UI writes the new
      // key from here on, so each fades on first save.
      //
      // Was a hand-rolled `searchNotes` special case (D2, 2026-09-10); now
      // reads the shared rename table, so the next rename cannot forget it.
      for (const [legacyId, currentId] of Object.entries(LEGACY_TOOL_IDS)) {
        if (
          toolConfig[currentId] === undefined &&
          toolConfig[legacyId] !== undefined
        ) {
          toolConfig[currentId] = toolConfig[legacyId];
        }
      }
      const toolsAfterConfig = Object.fromEntries(
        Object.entries(allTools).filter(
          ([id]) =>
            toolConfig[id]?.enabled !== false &&
            // Agentic Browsing (deterministic reads): when the extension is
            // reachable, `read_page_headless_or_browser` is the SINGLE reader —
            // it does a headless server fetch first, then escalates into the
            // browser (background → visible) in code. Drop the server-only
            // `read_page` so the model can't pick a path that can't escalate;
            // one tool, one deterministic ladder, no routing decision to get
            // wrong. (`open_tab_and_read` stays for an explicit visible-tab ask.)
            !(browserExtensionAvailable && id === "read_page"),
        ),
      );
      // Scribe (SCRIBE-PLAN P3, D10): the allowlist is the harness half of
      // "no dirty work" — editor, iteration, workflow, create_folder and
      // create_note are never attached, so the model cannot pick them.
      // Scribe also gets the garden's MCP tools, and every tool it has passes
      // one gate (lib/domain/ai/scribe/guard.ts). Imported here so other chats
      // don't load the MCP server.
      let tools = toolsAfterConfig;
      /** The guarded Scribe tools; nothing else may join them (see below). */
      let scribeGuarded: Set<string> | null = null;
      /** Scribe's MCP tools: which are loaded up front, and menu lines for the rest. */
      let scribeAlwaysLoaded: readonly string[] = [];
      let scribeExtraMenu: ExtraMenu | undefined;
      if (isScribeTurn && conversationIdForAssoc && toolCtx.addresses) {
        const [{ scribeMcpTools, scribeMenuLines }, { guardScribeTools }, { scribeApprovalStore }] = await Promise.all([
          import("@/lib/domain/ai/scribe/mcp-bridge"),
          import("@/lib/domain/ai/scribe/guard"),
          import("@/lib/domain/ai/scribe/approval-store"),
        ]);
        const bridged = await scribeMcpTools({ userId: session.user.id, origin: new URL(request.url).origin });
        tools = guardScribeTools(
          { ...applyScribeToolPolicy(toolsAfterConfig), ...bridged },
          {
            // Read from the database, never from the request body.
            allowChanges: (aiSettings as { scribe?: { allowChanges?: boolean } }).scribe?.allowChanges === true,
            addresses: toolCtx.addresses,
            store: scribeApprovalStore(session.user.id, conversationIdForAssoc, new URL(request.url).origin),
          },
        ) as typeof toolsAfterConfig;
        scribeGuarded = new Set(Object.keys(tools));
        scribeAlwaysLoaded = SCRIBE_ALWAYS_LOADED;
        scribeExtraMenu = scribeMenuLines(bridged);
      } else if (isScribeTurn) {
        // No session to tie approvals to: no tools at all.
        tools = {} as typeof toolsAfterConfig;
        scribeGuarded = new Set();
      }
      // read_content points at an image's text only when something can read it
      // this turn — registered (a browser asked for it) AND not switched off.
      toolCtx.imageTextReadable = READ_IMAGE_TEXT in tools;
      toolCtx.imageViewable = VIEW_IMAGE in tools;

      // What the model is TOLD it has. The `tools` object above stays
      // complete for the rest of this request: `activeTools` narrows only what
      // is serialized into the provider payload, while incoming tool calls
      // resolve against the full object (ai@6 `doParseToolCall`). So an
      // unadvertised tool costs zero tokens and still executes if the model
      // reaches for it — which is the recovery path that deleting destroyed.
      const advertised = new Set(Object.keys(tools));
      // Summoned mid-turn. Kept separate from `advertised` so the base set
      // stays the one the menu is computed against, and so a summon is visible
      // in diagnostics as something the model asked for rather than something
      // the turn always had. RATCHET: only ever added to within a turn.
      const activated = new Set<string>();
      const isAdvertised = (id: string) =>
        advertised.has(id) || activated.has(id);
      // The base policy plus what a bound charter adds — never a summon. Read
      // by the system-prompt flags so the prompt is the same on every request
      // of a turn (see the buildSystemPrompt call).
      const isOffered = (id: string) =>
        advertised.has(id) ||
        ((attachedCharterResolved || rootedCharterResolved) &&
          CHARTER_TURN_TOOLS.includes(id));

      // ADVERTISEMENT POLICY (AI-TOOL-SUMMONER-PLAN §3). Core tools are always
      // offered; a mode's tools are offered while that mode is live; everything
      // else is one `summon` away, listed in the menu at ~15 tokens each.
      //
      // This replaces the per-run tool diet, which cut 39 of 65 tools by a
      // hardcoded allowlist and left them unreachable for a whole 48-step
      // request. Measured: the full prefix is 31,149 tokens — 24% of a 128k
      // window, re-sent every step — against ~4.9k in plain chat and ~10.1k in
      // a co-browse run under this policy, with all 65 still reachable.
      const modes: string[] = [];
      if (editableContentId) modes.push("editor");
      if (coBrowseAvailable) modes.push("browser");
      if (itemIterationBudget != null) modes.push("runs");
      // Scribe: the allowlist IS the mode (menu.ts `scribe`) — its prompt
      // section names tools, so none may be withheld behind a summon.
      if (isScribeTurn) modes.push("scribe");

      const offered = new Set<string>(CORE_TOOL_IDS);
      for (const mode of modes) {
        for (const id of MODE_TOOL_IDS[mode] ?? []) offered.add(id);
      }
      for (const id of scribeAlwaysLoaded) offered.add(id);
      for (const id of Object.keys(tools)) {
        if (!offered.has(id)) advertised.delete(id);
      }

      // Predictive activation — the cheapest summon is the one never made.
      // A run declares what it will touch at approval, so those tools are
      // advertised BEFORE the turn's first inference: no step spent, and no
      // mid-turn prefix change to invalidate the cache. This is precisely the
      // path the 2026-09-17 run needed — it captures into a database, so it
      // must be able to read that database to dedupe against it.
      if (itemIterationBudget != null) {
        for (const id of ["query_database", "describe_database"]) {
          if (id in tools) advertised.add(id);
        }
      }
      // view_screen is advertised wherever it is registered (a vision model on
      // a surface that can capture) — AI-VIEW-SCREEN-PLAN D15. Summonable, it
      // was invisible: GPT-4o asked twice for "a screenshot of my screen"
      // called view_image on the bound file, then said it could not capture
      // the screen (owner smoke 2026-10-09). "Look at my screen" carries no
      // id or text a hint could name it from, so only advertising reaches it
      // (~200 tokens, only where it can run).
      if (VIEW_SCREEN in tools) advertised.add(VIEW_SCREEN);

      // P0 (AI v3 core S2): provider-native web search, resolved per active
      // provider at request composition. CRITICAL: key off the EXECUTED
      // provider, not the requested one — the resolver above may have landed
      // on a different vendor's connection (preset fall-through, feature
      // route), and attaching vendor A's server tool to vendor B's model
      // gets it silently dropped, leaving the model to flail on note tools.
      // Aggregator transports (gateway, OpenRouter) are skipped until their
      // provider-tool passthrough is verified. read_page (owned P1) always
      // remains available.
      const NATIVE_TOOL_VENDORS = new Set([
        "anthropic",
        "openai",
        "google",
        "xai",
      ]);
      // Vendor resolution: direct vendor connections use their preset;
      // gateway connections serve namespaced models ("anthropic/…") — the
      // prefix names the vendor that actually executes, and the Vercel AI
      // Gateway passes provider-defined tools through to it (owner
      // expectation: the Gateway serves everything; live smoke verifies).
      // Derived from the single executed-vendor identity (AI 3.4 review
      // fix) — same values as the old inline derivation, one source of truth.
      const executedProviderId = NATIVE_TOOL_VENDORS.has(executedVendorId)
        ? executedVendorId
        : null;
      // A model that rejects its vendor's hosted search (catalog
      // `nativeWebSearch: false`, or learned from a rejection) falls through
      // to the app-executed search below, like a vendor with none.
      const nativeSearch =
        executedProviderId &&
        NATIVE_TOOL_VENDORS.has(executedProviderId) &&
        supportsNativeWebSearch(executedProviderId, executedBareModelId)
          ? resolveNativeWebSearchTool(executedProviderId)
          : null;
      const searchEnabled = toolConfig["search_web"]?.enabled !== false;
      // Native search attaches AFTER the run narrowing above, so it must be
      // advertised explicitly — otherwise it would sit in `tools` unannounced
      // and the model would never know it could search.
      // Per-chat preference (owner, 2026-09-30): the model's own search by
      // default; "app" routes through the user's search connection even when
      // the model has its own — repeat-guarded, refusable in the reserved
      // tail, priced by that service. Honoured only when a connection exists.
      const preferAppSearch =
        body.searchBackend === "app" &&
        !!nativeSearch &&
        searchEnabled &&
        (await userHasSearchConnection(session.user.id));
      if (preferAppSearch) {
        (tools as Record<string, unknown>)["search_web"] =
          createAppWebSearchTool(session.user.id, toolCtx.addresses);
        advertised.add("search_web");
      } else if (nativeSearch && searchEnabled) {
        // Big-four: provider-native search (integrated, well-cited).
        (tools as Record<string, unknown>)["search_web"] = nativeSearch;
        advertised.add("search_web");
      } else if (
        !nativeSearch &&
        searchEnabled &&
        (await userHasSearchConnection(session.user.id))
      ) {
        // "Dumb models" (DeepSeek, Kimi, Mistral, Groq, local, …): no
        // native search, so attach the app-executed backend (v3.1) under
        // the SAME tool name — using the user's BYOK search connection.
        (tools as Record<string, unknown>)["search_web"] =
          createAppWebSearchTool(session.user.id, toolCtx.addresses);
        advertised.add("search_web");
      }

      // ── The summoner (AI-TOOL-SUMMONER-PLAN §3) ────────────────────────
      // Registered last, so `registered` covers every tool this turn has —
      // including the conditional browser/editor/search families above.
      // Repeat guard (§9): a byte-identical search within this request is
      // answered with a pointer to the first result. Wraps only app-run
      // tools that have an execute (provider-native search has none).
      const repeatedCalls = new Map<string, number>();
      for (const name of REPEAT_GUARDED_TOOLS) {
        const entry = (tools as Record<string, { execute?: unknown } | undefined>)[name];
        if (!entry || typeof entry.execute !== "function") continue;
        const original = entry.execute as (input: unknown, options: unknown) => unknown;
        entry.execute = async (input: unknown, options: unknown) => {
          const key = repeatedCallKey(name, input);
          const first = repeatedCalls.get(key);
          if (first !== undefined) {
            logger.info({
              layer: "ai",
              event: "ai:repeated_call_guarded",
              summary: `${name} repeated with identical input — answered from the first result`,
              attrs: { tool: name, first_step: first, step: stepsTracker.used + 1 },
            });
            return repeatedCallNotice(name, first);
          }
          repeatedCalls.set(key, stepsTracker.used + 1);
          return original(input, options);
        };
      }
      // Fails closed: on a Scribe turn, a tool added to this object after the
      // gate was applied is dropped unless it can't act (web search).
      if (scribeGuarded) {
        for (const name of Object.keys(tools)) {
          if (!scribeGuarded.has(name) && name !== "search_web") {
            delete (tools as Record<string, unknown>)[name];
            advertised.delete(name);
          }
        }
      }
      const registered = new Set(Object.keys(tools));
      (tools as Record<string, unknown>)[SUMMON_TOOL_ID] = createSummonTool({
        registered,
        activated,
        isAdvertised,
        schemaTokensFor: (id) =>
          estimateToolSchemaTokens((tools as Record<string, unknown>)[id]),
        extra: scribeExtraMenu,
      });
      // Core by construction: a menu the model cannot act on is worse than no
      // menu, so the one tool that acts on it is never itself summonable.
      advertised.add(SUMMON_TOOL_ID);

      // RESERVED TAIL, ENFORCED AT EXECUTE (§10 L2). prepareStep marks the
      // tail's steps; a server-run tool called there that is not a tail
      // tool is answered with a refusal instead of running. The tail used to
      // HIDE those tools, and every change to the tool list is a full cache
      // flush. Tools with no server execute (provider-native search, the
      // browser readers) cannot be refused here — the steps notice names the
      // tail tools for those.
      const tailGate: {
        active: boolean;
        allowed: readonly string[];
        remaining: number;
        /** The budget line for the NEXT step, carried on this step's first result. */
        notice: string | null;
        noticeStep: number;
        noticeCarriedForStep: number;
      } = {
        active: false,
        allowed: [],
        remaining: 0,
        notice: null,
        noticeStep: -1,
        noticeCarriedForStep: -1,
      };
      // A RESULT THAT NAMES A TOOL TURNS IT ON (AI-VIEW-SCREEN-PLAN D14).
      // read_content and mentions point the model at view_image /
      // read_image_text, which are summonable rather than advertised. GPT-4o
      // told to "call read_image_text" with no such tool in its list re-read
      // the note in a loop (owner smoke 2026-10-09). Telling the model to call
      // a tool it cannot see is the harness's bug, not the model's — so a
      // registered tool a result names is advertised from the next step.
      const RESULT_NAMED_TOOLS = [VIEW_IMAGE, READ_IMAGE_TEXT];
      const activateNamedTools = (text: unknown, source: string) => {
        if (typeof text !== "string") return;
        for (const id of RESULT_NAMED_TOOLS) {
          if (id in tools && !isAdvertised(id) && text.includes(id)) {
            activated.add(id);
            logger.info({
              layer: "ai",
              event: "ai:result_named_activation",
              summary: `${id} advertised — named by ${source}`,
              attrs: { tool: id, source },
            });
          }
        }
      };
      for (const [name, entry] of Object.entries(
        tools as Record<string, { execute?: unknown } | undefined>,
      )) {
        if (!entry || typeof entry.execute !== "function") continue;
        const original = entry.execute as (input: unknown, options: unknown) => unknown;
        entry.execute = async (input: unknown, options: unknown) => {
          if (tailGate.active && !tailGate.allowed.includes(name)) {
            logger.info({
              layer: "ai",
              event: "ai:tail_refused",
              summary: `${name} called in the reserved tail — refused`,
              attrs: { tool: name, remaining: tailGate.remaining },
            });
            return tailRefusalNotice({
              tool: name,
              tailTools: tailGate.allowed,
              remaining: tailGate.remaining,
            });
          }
          const output = await original(input, options);
          activateNamedTools(output, name);
          // THE BUDGET RIDES THE RESULT (§10 round 3). A trailing harness
          // USER message on every step froze the provider cache at the
          // user's own message — every run with the notice froze there,
          // and ecf1d0e5's requests without it cached normally. A line
          // inside a tool result becomes ordinary history that never
          // changes, so the prompt only grows. Once per step.
          if (tailGate.notice && tailGate.noticeCarriedForStep !== tailGate.noticeStep) {
            const carried = withBudgetNotice(output, tailGate.notice);
            if (carried !== output) tailGate.noticeCarriedForStep = tailGate.noticeStep;
            return carried;
          }
          return output;
        };
      }

      // Restore this TURN's earlier summons. A turn is not a request: every
      // client-executed tool (co_browse_*, read_current_page, list_tabs, the
      // browser readers) submits its result from the browser and opens a new
      // request, which used to start with an empty activation set. A summon
      // therefore died at the first browser action, and the model spent the
      // rest of the turn calling tools whose schemas it could no longer see.
      for (const id of activationsFromHistory(
        (body as { messages?: unknown[] }).messages ?? [],
        registered,
      )) {
        activated.add(id);
      }
      // …and this turn's name-activations (D14): a client-run tool opens a new
      // request, which must still advertise what an earlier result named.
      {
        const history = (body as { messages?: UIMessage[] }).messages ?? [];
        const lastUser = history.map((m) => m.role).lastIndexOf("user");
        for (const message of history.slice(lastUser + 1)) {
          for (const part of message.parts ?? []) {
            const output = (part as { output?: unknown }).output;
            if (typeof output === "string") activateNamedTools(output, "turn-history");
          }
        }
      }

      // Ordering is the only focus mechanism a menu has. Tool absence used to
      // keep a run on task; discoverability gives that up, so the families the
      // current mode actually touches are read first.
      const leadWith: ToolFamily[] = [];
      if (itemIterationBudget != null) leadWith.push("runs", "databases", "web");
      if (coBrowseAvailable) leadWith.push("browser");
      if (editableContentId) leadWith.push("editor");
      const toolMenu = buildToolMenu({
        registered,
        advertised,
        leadWith,
        extra: scribeExtraMenu,
      });

      // Resolve attachments for the model: keep file parts the active
      // provider can consume natively (images for vision; PDFs for
      // Anthropic/Google), and inline the server-extracted text for
      // everything else — so the displayed/persisted message stays a clean
      // chip while the model still receives the content.
      const audioCapable = effectiveCapabilities({ id: activeModelId }).has(
        "audio-input",
      );
      // Repair dangling tool calls BEFORE conversion (S4 smoke finding):
      // an approval that never executed (network error, user typed past
      // it) leaves tool_use without tool_result — Anthropic 400s on every
      // later send, poisoning the conversation. Moved-past pre-output
      // parts become honest error results; the live last message is
      // untouched (that's the resume path).
      // Payload diet server-side too (defense in depth — other surfaces
      // and previously-persisted conversations still carry ciphertext).
      const repairedMessages = compactToolOutputs(
        repairDanglingToolCalls(messages),
      );
      // Context diet (S7/S8): both transforms apply ONLY to this
      // model-message path — repairedMessages stays intact for
      // originalMessages/persistence.
      //   - supersedePerceptionHistory: raw perception outputs behind the
      //     latest distillation point (checkpoint OR findings record) and
      //     any re-readable read from an earlier turn collapse to stubs —
      //     the ledger / the reply is the memory. Never gated on an active
      //     run (AI-CONTEXT-ECONOMICS-PLAN D1: the old boundary switched
      //     off when a run ended, re-sending 905 kB per request after).
      //   - supersedeWriteInputs: a successful insert_rows / update_rows /
      //     record_item_result behind the same boundaries keeps its
      //     addresses and drops its payload — the database or ledger is the
      //     durable home (plan B1, ~324 kB of generated text on the
      //     evidence thread). Outputs untouched.
      //   - stripReasoningForResend: reasoning parts are model OUTPUT with
      //     no resend value for non-Anthropic providers, yet
      //     convertToModelMessages forwards them as input verbatim (~100k
      //     chars replayed per request in the measured DeepSeek run).
      //   - dedupeRepeatedToolParts: a tool call whose id already appeared
      //     is dropped whole; a call whose input+output are byte-identical
      //     to an earlier one keeps a pointer stub (plan A2, ~543 kB on the
      //     evidence thread). Applied AFTER the index-keyed folds so their
      //     states are computed on the shape the UI sees — this is the only
      //     pass that removes parts.
      //   - stripOpenAIItemReferences: dead `openai.itemId` pointers replay as
      //     item_reference against an expired server-side store, 400ing every
      //     send in the conversation (#193). Heals transcripts poisoned before
      //     the `store: false` option below existed.
      const resolvedMessages = resolveAttachmentsForModel(
        stripOpenAIItemReferences(
          // A denied approval without a client reason reads as a bare
          // "Tool execution denied." — teach instead (plan §6b.4).
          teachDeniedApprovals(
          dedupeRepeatedToolParts(
            stripReasoningForResend(
              // Bulk database reads fold by lifetime (turn/run/chat) — plan
              // AI-BULK-ROW-READING §4.6; pinned reads survive, `turn`
              // reads collapse once a newer user message exists.
              supersedeBulkReads(
                supersedeWriteInputs(
                  supersedePerceptionHistory(
                    // User context marks go FIRST (CONTEXT-WINDOW-EDITOR-PLAN
                    // §5): they stub, never remove, so every index-keyed
                    // fold map below still describes the shape the UI sees.
                    applyUserContextMarks(repairedMessages, executedVendorId),
                  ),
                ),
                { pinnedAllowanceTokens: bulkReadPinnedAllowance },
              ),
              executedVendorId,
            ),
          ),
          ),
        ),
        executedVendorId,
        audioCapable,
        visionCapable,
      );

      // Convert UIMessages to ModelMessages for streamText
      // view_screen results carry a URL; hand the image itself to the model —
      // inside the tool result where the adapter supports it, as a labelled
      // image part where it doesn't (AI-VIEW-SCREEN-PLAN D8). Touches only
      // view_screen parts; folded (earlier-turn) results carry no image.
      const screenMode = screenDeliveryMode(activeConnection?.adapterKind);
      let modelMessages = deliverScreenCaptures(
        await convertToModelMessages(
          resolvedMessages as Parameters<typeof convertToModelMessages>[0],
        ),
        screenMode,
      );

      // Fetch mentioned content for @ mentions (max 5 to limit token usage)
      // EVERY side chat attaches the content it lives under (owner directive
      // 2026-09-11, generalizing the charter rule): the bound content rides
      // as an implicit FIRST mention, so its body / folder capsule / database
      // digest loads the way an @-mention's does — no read_content
      // round-trip. Charters take the charter path instead (progressive
      // disclosure), a chat or workflow is its own subject, and an explicit
      // mention of the same id dedupes. The bound content gets its own slot
      // so it never eats one of the user's five.
      const boundAttachId =
        contentId &&
        !isChatContent &&
        !openWorkflowTitle &&
        contentId !== boundCharterId &&
        contentId !== routingRootedCharterId
          ? contentId
          : null;
      // A mentioned charter is loaded as the charter (standing rules +
      // phase), not as a mention capsule too — once, not twice.
      const requestedMentionIds: string[] = Array.isArray(body.mentionedContentIds)
        ? body.mentionedContentIds.filter(
            (id: unknown): id is string =>
              typeof id === "string" && id !== mentionedCharterId,
          )
        : [];
      if (conversationIdForAssoc && mentionedCharterId) {
        void addAutoAssociation(
          session.user.id,
          conversationIdForAssoc,
          mentionedCharterId,
          "mention",
        ).catch(() => null);
      }
      const mentionedContentIds: string[] = boundAttachId
        ? [boundAttachId, ...requestedMentionIds.filter((id) => id !== boundAttachId)]
        : requestedMentionIds;
      const mentionCap = boundAttachId ? 6 : 5;

      // Auto-association interceptor (Session 4a):
      // When this turn is bound to a Conversation entity (sidebar's
      // multi-conv mode), each @mention writes an `auto` association.
      // Folder cascade is intentionally not handled — folder mentions
      // bind to the folder only, per the locked plan decision.
      // (conversationIdForAssoc is hoisted above toolCtx — S3.)
      if (conversationIdForAssoc && mentionedContentIds.length > 0) {
        // Fire-and-forget — failure here shouldn't block the chat call.
        // Each call is idempotent (upsert) and capped via LRU inside.
        void Promise.all(
          mentionedContentIds.slice(0, mentionCap).map((cid) =>
            addAutoAssociation(
              session.user.id,
              conversationIdForAssoc,
              cid,
              "mention",
            ).catch(() => null),
          ),
        );
      }

      let mentionedContext = "";
      if (mentionedContentIds.length > 0) {
        const mentionedNodes = await withSpan(
          { layer: "content", name: "mentions_fetch" },
          { attrs: { requested: mentionedContentIds.length } },
          async (span) => {
            const result = await prisma.contentNode.findMany({
              where: {
                id: { in: mentionedContentIds.slice(0, mentionCap) },
                ownerId: session.user.id,
                deletedAt: null,
              },
              include: {
                // tiptapJson rides along so folder wiki-links inside a
                // mentioned note can get the capsule treatment below.
                notePayload: { select: { searchText: true, tiptapJson: true } },
                // File mentions (e-books especially) render from their own
                // payload instead of "(no text content available)".
                filePayload: { select: { mimeType: true, searchText: true } },
              },
            });
            span.attr("found", result.length).summary(`${result.length} mentions`);
            return result;
          },
        );

        if (mentionedNodes.length > 0) {
          // Folder mentions (FOLDER-CONTEXT-CAPSULE-PLAN Phase 4): the gate
          // runs server-side BEFORE prompt assembly — authoritative stage of
          // the two-stage gate (sweep B5; the composer pre-flight usually
          // makes this a cheap coverage check). Ladder D5: fresh capsule →
          // stale capsule, flagged → honest absence. Gates run in parallel
          // so multiple folder mentions share the wait.
          const folderSections = new Map<string, string>();
          await Promise.all(
            mentionedNodes
              .filter((node) => node.contentType === "folder")
              .map(async (node) => {
                folderSections.set(
                  node.id,
                  await buildFolderMentionSection(
                    session.user.id,
                    node.id,
                    node.title,
                    undefined,
                    summaryWriter
                  )
                );
              })
          );

          // Transitive folder links (capsule-plan follow-up): a mentioned
          // NOTE that wiki-links folders behaves like mentioning those
          // folders directly — same rule as a playbook's [[refs]]. Id-first
          // resolution with exact-title fallback, deduped against direct
          // mentions, capped at 3.
          const linkedFolderSections: string[] = [];
          try {
            const linkedRefs = mentionedNodes
              .filter((node) => node.contentType !== "folder")
              .flatMap((node) =>
                collectWikiLinkRefs(
                  (node.notePayload?.tiptapJson ?? null) as JSONContent | null
                )
              );
            if (linkedRefs.length > 0) {
              const mentionedIds = new Set(mentionedNodes.map((n) => n.id));
              const idRefs = linkedRefs
                .map((ref) => ref.targetId)
                .filter((id): id is string => !!id);
              const titleRefs = [
                ...new Set(
                  linkedRefs
                    .filter((ref) => !ref.targetId)
                    .map((ref) => ref.targetTitle)
                ),
              ];
              const linkedFolders = await prisma.contentNode.findMany({
                where: {
                  ownerId: session.user.id,
                  contentType: "folder",
                  deletedAt: null,
                  OR: [
                    ...(idRefs.length > 0 ? [{ id: { in: idRefs } }] : []),
                    ...(titleRefs.length > 0
                      ? [{ title: { in: titleRefs } }]
                      : []),
                  ],
                },
                select: { id: true, title: true },
                take: 3,
              });
              for (const folder of linkedFolders) {
                if (mentionedIds.has(folder.id)) continue;
                linkedFolderSections.push(
                  await buildFolderMentionSection(
                    session.user.id,
                    folder.id,
                    folder.title,
                    3000,
                    summaryWriter
                  )
                );
              }
            }
          } catch (linkError) {
            logger.warn({
              layer: "ai",
              event: "ai_context:linked_folder_caught",
              summary:
                "transitive folder-link resolution failed — continuing without it",
              error: linkError,
            });
          }

          // Database mentions inject the schema capsule (plan Phase 6b) —
          // the generic branch below reads notePayload, which a data node
          // does not have, so without this a mentioned database injected
          // literally "(no text content available)" and the model never
          // learned the id its tools take (owner report, 2026-08-27).
          // Promoted row pages likewise append their cells.
          const dataSections = new Map<string, string>();
          const rowPropSections = new Map<string, string>();
          try {
            const { buildDataSchemaDigest, buildRowPropertiesBlock } =
              await import("@/lib/domain/data/server/digest");
            await Promise.all([
              ...mentionedNodes
                .filter((node) => node.contentType === "data")
                .map(async (node) => {
                  const digest = await buildDataSchemaDigest(node.id);
                  if (digest) dataSections.set(node.id, digest);
                }),
              ...mentionedNodes
                .filter((node) => node.contentType === "note")
                .map(async (node) => {
                  const block = await buildRowPropertiesBlock(node.id);
                  if (block) rowPropSections.set(node.id, block);
                }),
            ]);
          } catch (dataError) {
            logger.warn({
              layer: "ai",
              event: "ai_context:data_mention_caught",
              summary: "data mention capsule failed — name-only fallback",
              error: dataError,
            });
          }

          // E-book mentions (and the open/bound book — it rides as the first
          // implicit mention) get the reader's capsule: what the book is,
          // where the user is in it, and what they highlighted.
          const bookSections = new Map<string, string>();
          try {
            const { buildBookCapsule, isBookMimeType } = await import(
              "@/lib/domain/reader/server/ai-capsule"
            );
            await Promise.all(
              mentionedNodes
                .filter(
                  (node) =>
                    (node.contentType === "file" &&
                      (isBookMimeType(node.filePayload?.mimeType) ||
                        // A saved paper stored as a PDF: its research capsule.
                        node.filePayload?.mimeType === "application/pdf")) ||
                    // Library books kept as links (no free download);
                    // the capsule returns null for ordinary links.
                    node.contentType === "external",
                )
                .map(async (node) => {
                  const capsule = await buildBookCapsule(session.user.id, node.id);
                  if (capsule) bookSections.set(node.id, `### ${node.title}\n${capsule}`);
                }),
            );
          } catch (bookError) {
            logger.warn({
              layer: "ai",
              event: "ai_context:book_mention_caught",
              summary: "book mention capsule failed — generic fallback",
              error: bookError,
            });
          }

          const sections = mentionedNodes.map((node) => {
            const folderSection = folderSections.get(node.id);
            if (folderSection) return folderSection;
            const dataSection = dataSections.get(node.id);
            if (dataSection) return dataSection;
            const bookSection = bookSections.get(node.id);
            if (bookSection) return bookSection;
            // An image file with no extracted text: say it is an image and how
            // to read it. The generic branch below said "(no text content
            // available)", and the model reported a book-cover PNG as empty
            // without trying read_image_text (owner smoke, 2026-10-09).
            const fileMime = node.filePayload?.mimeType ?? "";
            if (node.contentType === "file" && fileMime.startsWith("image/") && !node.filePayload?.searchText?.trim()) {
              return `### ${node.title}\n${describeImageMention(node.id, fileMime, toolCtx.imageTextReadable === true, toolCtx.imageViewable === true)}`;
            }
            // Derive live from the JSON, never trust the materialized column:
            // it may predate the private-content strip (or the atomic-inline
            // fix) — the same reason read_content re-derives. A note whose
            // author just commented out a passage must not have that passage
            // ride into the prompt as its own implicit mention.
            const live = node.notePayload?.tiptapJson
              ? extractSearchTextFromTipTap(
                  node.notePayload.tiptapJson as JSONContent,
                ).trim()
              : "";
            const text =
              live ||
              node.notePayload?.searchText ||
              node.filePayload?.searchText?.trim() ||
              "(no text content available)";
            const props = rowPropSections.get(node.id);
            return `### ${node.title}\n${props ? `${props}\n\n` : ""}${text.slice(0, 2000)}`;
          });
          sections.push(...linkedFolderSections);
          // `[[Database#Column]]` links in the mentioned notes: the column's
          // header + description (lib/domain/data/server/column-links.ts),
          // from the private-stripped JSON the text above was derived from.
          const mentionedColumns = await describeLinkedColumns(
            session.user.id,
            mentionedNodes.flatMap((node) =>
              node.notePayload?.tiptapJson &&
              !folderSections.has(node.id) &&
              !dataSections.has(node.id)
                ? collectColumnLinkIds(
                    stripPrivateContent(node.notePayload.tiptapJson as JSONContent),
                  )
                : [],
            ),
          );
          if (mentionedColumns) sections.push(mentionedColumns);
          // What each mentioned NOTE holds (holds-index.ts): every note can
          // hold content like a folder, and its text alone doesn't say so.
          for (const node of mentionedNodes) {
            if (node.contentType !== "note" || folderSections.has(node.id) || dataSections.has(node.id)) continue;
            const held = await describeHeldContent(session.user.id, node.id);
            if (held) sections.push(`### ${node.title} — what it holds\n${held}`);
          }
          mentionedContext = `\n\nThe user has referenced the following content:\n\n${sections.join("\n\n")}`;
        }
      }

      // Mentioned COLUMNS: header + description from the one describer, and
      // their databases attached to the chat so query_database reaches them
      // (a column mention is a mention of its table too).
      if (columnMentionIds.length > 0) {
        const columnsBlock = await describeLinkedColumns(session.user.id, columnMentionIds);
        if (columnsBlock) {
          mentionedContext += mentionedContext
            ? `\n\n${columnsBlock}`
            : `\n\nThe user has referenced the following database columns:\n\n${columnsBlock}`;
        }
        if (conversationIdForAssoc) {
          const columnTables = await prisma.dataColumn
            .findMany({
              where: { id: { in: onlyUuids(columnMentionIds) }, deletedAt: null },
              select: { tableId: true },
            })
            .catch(() => []);
          void Promise.all(
            Array.from(new Set(columnTables.map((column) => column.tableId))).map((tableId) =>
              addAutoAssociation(session.user.id, conversationIdForAssoc, tableId, "mention").catch(
                () => null,
              ),
            ),
          );
        }
      }

      // Folder Studio grounding (Phase 3): a conversation whose contentId is
      // one of the user's folders gets that folder's selected sources in the
      // system prompt. Returns null fast for non-folders; grounding is
      // additive and must never block the chat.
      if (contentId) {
        try {
          const folderGrounding = await withSpan(
            { layer: "ai", name: "studio_folder_grounding" },
            { summary: "assemble folder sources" },
            async () =>
              assembleFolderChatContext(session.user.id, contentId),
          );
          if (folderGrounding) {
            mentionedContext += `\n\n${folderGrounding}`;
            // Auto-context (stale-while-revalidate): THIS message used the
            // context as-is; drain any dirty/uncovered Context in the folder
            // behind the response so the next message is grounded fresher.
            // Self-gates on the user's autoContextMode.
            after(() =>
              refreshContextOnAccess(session.user.id, contentId, {
                writer: summaryWriter,
              })
            );
          }
        } catch (groundingError) {
          logger.warn({
            layer: "ai",
            event: "studio:chat:grounding_failed",
            summary: "folder grounding failed — continuing without it",
            error: groundingError,
          });
        }

        // Database sidechat grounding (plan Phase 6): a conversation bound
        // to a data node gets its schema capsule exactly like a mention —
        // without this, "insert a row in this file" left the model blind
        // to the very database the chat was opened on, hunting through
        // note search for an id it could never find (owner report,
        // 2026-08-27).
        try {
          // Advertise ONLY what the settings filter will actually serve
          // (owner report, 2026-08-28: the grounding named all four tools
          // while three were disabled in settings — actively instructing
          // the model to call tools the route had filtered out, which the
          // SDK surfaces as an unavailable-tool error). Disabled tools are
          // named as disabled so the model can tell the USER why.
          const DATA_TOOL_SET = [
            "query_database",
            "describe_database",
            "insert_rows",
            "update_row",
          ];
          const enabledDataTools = DATA_TOOL_SET.filter(
            (tid) => toolConfig[tid]?.enabled !== false
          );
          const disabledDataTools = DATA_TOOL_SET.filter(
            (tid) => toolConfig[tid]?.enabled === false
          );
          const availabilityLine =
            enabledDataTools.length === 0
              ? "ALL database tools are DISABLED in the user's settings. Do not attempt to call any of them. If the user asks for database operations, tell them to enable the tools under Settings → AI → AI Tools → Databases."
              : `Database tools available this turn: ${enabledDataTools.join(", ")}. For FILTERED, sorted, or full-column row reads — and for every write — use these. (read_content returns this database's schema plus a short row preview, which is enough to see what is here; it cannot filter, sort, page, or write.)${
                  disabledDataTools.length > 0
                    ? ` DISABLED in the user's settings (never call these; tell the user to enable them under Settings → AI → AI Tools → Databases if needed): ${disabledDataTools.join(", ")}.`
                    : " Disregard any earlier statements in this conversation that they were unavailable; verify current values with query_database instead of trusting prior turns."
                }`;
          const boundData = await prisma.contentNode.findFirst({
            where: {
              id: contentId,
              ownerId: session.user.id,
              contentType: "data",
              deletedAt: null,
            },
            select: { id: true },
          });
          if (boundData) {
            const { buildDataSchemaDigest } = await import(
              "@/lib/domain/data/server/digest"
            );
            const digest = await buildDataSchemaDigest(contentId);
            if (digest) {
              // Stale-history armor (owner report, 2026-08-28): a long
              // thread can carry the model's own earlier claims that these
              // tools failed or don't exist — grounding is per-request, so
              // state the current truth explicitly.
              mentionedContext += `\n\nThis chat is open on the following database:\n\n${digest}\n\n${availabilityLine}`;
            }
          } else {
            // A chat bound to a promoted row's PAGE is bound to the row
            // (owner report, 2026-08-28: the model read the note, renamed
            // it, and declared the database unreachable — it never knew
            // the open note IS a row of it). Ground with the linkage, the
            // row's cells, and the table's capsule so the tools are
            // addressable without a search.
            const boundRow = await prisma.dataRow.findFirst({
              where: { contentId, deletedAt: null },
              select: {
                tableId: true,
                table: { select: { content: { select: { title: true } } } },
              },
            });
            if (boundRow) {
              const { buildDataSchemaDigest, buildRowPropertiesBlock } =
                await import("@/lib/domain/data/server/digest");
              const [props, digest] = await Promise.all([
                buildRowPropertiesBlock(contentId),
                buildDataSchemaDigest(boundRow.tableId),
              ]);
              const parts = [
                `This chat is open on a row PAGE of the database "${boundRow.table.content.title}" — the open note and the database row are the SAME record (title sync is two-way: renaming either renames both).`,
              ];
              if (props) parts.push(props);
              if (digest) parts.push(digest);
              parts.push(
                "When a request could mean either the note BODY or the row's CELLS and the outcome differs, ask the user which they mean — name both options briefly instead of guessing."
              );
              parts.push(availabilityLine);
              mentionedContext += `\n\n${parts.join("\n\n")}`;
            }
          }
        } catch (dataGroundingError) {
          logger.warn({
            layer: "ai",
            event: "data:chat:grounding_failed",
            summary: "database grounding failed — continuing without it",
            error: dataGroundingError,
          });
        }
      }
      // A mention that tells the model to call an image tool advertises it
      // from the first step (D14) — same rule as a tool result naming one.
      activateNamedTools(mentionedContext, "mention");

      // Playbook progressive disclosure (AI v3.2 T3): inject standing rules
      // + the ACTIVE PHASE ONLY — never the whole playbook. `[[wiki-link]]`
      // references in that phase surface as a manifest the model traces on
      // demand via read_content; sub-playbooks (a linked note OR folder that is
      // itself marked as a playbook) are called out so the model follows
      // their own directives rather than treating them as passive reading.
      let charterContext = "";
      // The charter parsed on either context path below — its `Ingest in
      // full:` tables are loaded once both paths have run (§10 round 5).
      let charterParsedForIngest: ParsedCharter | null = null;
      let attachedCharterResolved = false;
      let rootedCharterResolved = false;
      let attachedPlaybookTitle = "";
      // An EXPLICIT attach (/playbook picker) gets the full progressive
      // disclosure below — standing rules + the active phase + reference
      // manifest, and flips the checkpoint cadence.
      // A chat BOUND to a charter is attached to it (boundCharterId, resolved
      // with the routing block above) — the former "ambient awareness" tier
      // is gone (owner directive 2026-09-11, reversing the 2026-08 call).
      const explicitPlaybookId =
        typeof body.charterId === "string" ? body.charterId : boundCharterId;
      const rootedPlaybookId =
        !explicitPlaybookId &&
        contentId &&
        requestsRootedCharterExecution(messages)
          ? contentId
          : null;
      if (explicitPlaybookId) {
        try {
          // Editor extensions for LOSSLESS playbook rendering (v3.6) — built
          // once per request, only on the playbook path.
          const serverExtensions = getServerExtensions();
          const charterNode = await prisma.contentNode.findFirst({
            where: {
              id: explicitPlaybookId,
              ownerId: session.user.id,
              // Folders can carry a notePayload (the folder "Notes" editor),
              // so a folder marked as a playbook is a legitimate source, not
              // just a dedicated note.
              contentType: { in: ["note", "folder"] },
              deletedAt: null,
            },
            select: {
              title: true,
              notePayload: { select: { tiptapJson: true, metadata: true } },
            },
          });
          if (
            charterNode?.notePayload &&
            isCharterMetadata(charterNode.notePayload.metadata)
          ) {
            attachedCharterResolved = true;
            attachedPlaybookTitle = charterNode.title;
            // Context diet (S7-C2): read_content answers this id with a
            // pointer — the body is already injected below.
            toolCtx.activeCharter = {
              contentId: explicitPlaybookId,
              title: charterNode.title,
            };
            const parsed = parseCharter(
              charterNode.notePayload.tiptapJson as JSONContent,
            );
            charterParsedForIngest = parsed;
            // LEDGER AWARENESS (owner directive 2026-09-11). The master
            // ledger is minted at mark and referenced to this charter, but
            // no prompt string ever said so — "create the charter's
            // database" routed to propose_output_database and produced an
            // orphan table. Name the ledger, its shape, and the tools that
            // may touch it.
            const stampedMasterId = (
              charterNode.notePayload.metadata as Record<string, unknown> | null
            )?.[MASTER_LEDGER_META_KEY];
            const masterLedger =
              typeof stampedMasterId === "string"
                ? await prisma.contentNode.findFirst({
                    where: {
                      id: stampedMasterId,
                      ownerId: session.user.id,
                      contentType: "data",
                      deletedAt: null,
                    },
                    select: { id: true, title: true },
                  })
                : null;
            // Reuse by default (owner rule 2026-10-09): the model can only
            // continue a quest it knows the name of — list them.
            const existingQuests = masterLedger
              ? await listQuestLabels(masterLedger.id, await tableColumnKeys(masterLedger.id)).catch(() => [])
              : [];
            const questsNote = existingQuests.length
              ? ` Existing quests (REUSE one — pass its exact name as \`quest\`; an item such as one job is never its own quest): ${existingQuests
                  .slice(0, 12)
                  .map((q) => `"${q}"`)
                  .join(", ")}${existingQuests.length > 12 ? ", …" : ""}.`
              : "";
            const ledgerNote = masterLedger
              ? `\n\n**Ledgers:** this charter's master ledger is the database "${masterLedger.title}" (id ${masterLedger.id}) — one row per QUEST (an ongoing matter, e.g. one job hunt).${questsNote} A quest and its per-item QUEST LEDGER are created when the user approves propose_item_iteration with a \`quest\` name; never create quest rows by hand. The user may extend either ledger with propose_database_columns (add-only). Their SYSTEM columns are locked — no rename, retype, option edit, or delete — say so if asked. Do NOT call propose_output_database to "create this charter's database": it exists. Output databases are only for CAPTURED items (captureTo).`
              : "";
            const placeholderCount = countStarterPlaceholderPhases(parsed);
            const placeholderNote =
              placeholderCount > 0
                ? `\n\n**Unfilled template:** ${placeholderCount} phase heading${placeholderCount === 1 ? " is" : "s are"} still the starter placeholder ("[name the first phase]"). Tell the user before running anything, and never execute a placeholder phase — ask them to rename or delete it.`
                : "";
            // P12: a note that repeats itself is loaded ONCE and said so —
            // the copies would otherwise read as phases (and cost their
            // tokens on every turn).
            const duplicateCopies = parsed.duplicatePhasesCollapsed ?? 0;
            const duplicateNote =
              duplicateCopies > 0
                ? `\n\n**Duplicated note:** this charter's note repeats identical content ${duplicateCopies + 1} times (${duplicateCopies} duplicate ${duplicateCopies === 1 ? "copy" : "copies"} collapsed — likely a sync glitch). Only ONE copy is loaded; the copies are NOT extra phases. Mention it to the user once so they can clean the note.`
                : "";
            if (duplicateCopies > 0) {
              logger.warn({
                layer: "ai",
                event: "charter:duplicate_content_collapsed",
                summary: `charter note repeats its content ${duplicateCopies + 1}×; one copy loaded`,
                attrs: { charterId: explicitPlaybookId, copies: duplicateCopies + 1 },
              });
            }
            if (parsed.phases.length > 0) {
              const rawIndex =
                typeof body.activePhaseIndex === "number" ? body.activePhaseIndex : 0;
              const phaseIndex = Math.min(
                Math.max(rawIndex, 0),
                parsed.phases.length - 1,
              );
              const phase = parsed.phases[phaseIndex];
              toolCtx.charterFinalPhase = phaseIndex === parsed.phases.length - 1;
              charterOutputDirectives.push(
                ...extractCharterOutputDirectives(parsed, [phaseIndex]),
              );

              // Reference manifest: title-resolve every [[link]] in the
              // standing rules + active phase (a hand-typed wiki-link
              // carries only its title; picker-made ones also carry
              // `targetId` — see lib/domain/editor/extensions/wiki-link.ts).
              const allRefs = [
                ...parsed.standingRules.references,
                ...phase.references,
              ];
              const phaseText = renderCharterSection(
                phase.content,
                serverExtensions,
              );
              const referenceContext = await resolveCharterReferenceContext(
                session.user.id,
                allRefs,
                phase.references,
                summaryWriter,
              );
              configurePhaseCheckpointGate(phaseCheckpointGate, {
                phaseTitle: phase.title,
                phaseText,
                referenceContentIds:
                  referenceContext.activeReferenceContentIds,
                researchToolsAvailable:
                  isAdvertised("search_web") || isAdvertised("read_page"),
                referenceToolAvailable: isAdvertised("read_content"),
              });
              recordCompletedPhaseToolsFromMessages(
                phaseCheckpointGate,
                messages,
              );

              // Phase table-of-contents: the model sees the whole run's SHAPE
              // (every phase title) but only the current phase's DETAIL. Without
              // this it can't honor "announce the next phase" — under
              // progressive disclosure it never saw the other phases.
              const phaseToc = parsed.phases
                .map(
                  (p, i) =>
                    `${i + 1}. ${p.title}${i === phaseIndex ? "  ← current (only this phase's detail is loaded)" : ""}`,
                )
                .join("\n");

              const standingText = renderCharterSection(
                parsed.standingRules.content,
                serverExtensions,
              );
              charterContext =
                `\n\n## Active Charter: "${charterNode.title}"\n` +
                `This charter is ALREADY ATTACHED${explicitPlaybookId === mentionedCharterId ? " (the user @-mentioned it)" : ""} and loaded below — when the user asks to run "this charter" (or a bare "run it"/"go"), THIS is it. Do not search notes or read anything else to find it; act on the content already provided here.\n` +
                `Phase ${phaseIndex + 1} of ${parsed.phases.length}: "${phase.title}"\n\n` +
                `**Phases:**\n${phaseToc}\n\n` +
                (standingText
                  ? `**Standing rules (always apply):**\n${standingText}\n\n`
                  : "") +
                `**Current phase (the ONLY phase detail loaded):**\n${phaseText}${referenceContext.manifest}\n\n${CHARTER_SCHEMA_PREFLIGHT}` +
                ledgerNote +
                placeholderNote +
                duplicateNote;
            } else {
              // A valid marked playbook can be empty. Keep its explicit
              // identity in context instead of silently falling through to
              // discovery/rooted-note behavior; the assistant should report
              // the missing instructions, never search for a replacement.
              charterContext =
                `\n\n## Active Charter: "${charterNode.title}"\n` +
                "This charter is explicitly attached, but it contains no instructions. Do not search for another charter. Tell the user this attached charter is empty and needs content before it can run." +
                ledgerNote;
            }
          }
        } catch (playbookError) {
          logger.warn({
            layer: "ai",
            event: "playbook:chat:injection_failed",
            summary: "playbook context injection failed — continuing without it",
            error: playbookError,
          });
        }
      } else if (rootedPlaybookId) {
        try {
          // Editor extensions for LOSSLESS playbook rendering (v3.6).
          const serverExtensions = getServerExtensions();
          const rootedNode = await prisma.contentNode.findFirst({
            where: {
              id: rootedPlaybookId,
              ownerId: session.user.id,
              contentType: { in: ["note", "folder"] },
              deletedAt: null,
            },
            select: {
              title: true,
              notePayload: { select: { tiptapJson: true } },
            },
          });
          if (rootedNode?.notePayload) {
            const parsed = parseCharter(
              rootedNode.notePayload.tiptapJson as JSONContent,
            );
            charterParsedForIngest = parsed;
            rootedCharterResolved = true;
            // Rooted execution shows every phase at once, so only a
            // one-phase charter's checkpoint is known to be the last.
            toolCtx.charterFinalPhase = parsed.phases.length <= 1;
            attachedPlaybookTitle = rootedNode.title;
            // Context diet (S7-C2): same pointer rule for rooted execution.
            toolCtx.activeCharter = {
              contentId: rootedPlaybookId,
              title: rootedNode.title,
            };
            charterOutputDirectives.push(
              ...extractCharterOutputDirectives(parsed),
            );

            const standingText = renderCharterSection(
              parsed.standingRules.content,
              serverExtensions,
            );
            const activePhase = parsed.phases[0];
            const allReferences = [
              ...parsed.standingRules.references,
              ...parsed.phases.flatMap((phase) => phase.references),
            ];
            const referenceContext = await resolveCharterReferenceContext(
              session.user.id,
              allReferences,
              activePhase?.references ?? [],
              summaryWriter,
            );
            if (activePhase) {
              configurePhaseCheckpointGate(phaseCheckpointGate, {
                phaseTitle: activePhase.title,
                phaseText: renderCharterSection(
                  activePhase.content,
                  serverExtensions,
                ),
                referenceContentIds:
                  referenceContext.activeReferenceContentIds,
                researchToolsAvailable:
                  isAdvertised("search_web") || isAdvertised("read_page"),
                referenceToolAvailable: isAdvertised("read_content"),
              });
              recordCompletedPhaseToolsFromMessages(
                phaseCheckpointGate,
                messages,
              );
            }
            const phaseText = parsed.phases
              .map(
                (phase, index) =>
                  `### Phase ${index + 1}: ${phase.title}\n${renderCharterSection(phase.content, serverExtensions)}`,
              )
              .join("\n\n");
            charterContext =
              `\n\n## Active Charter: "${rootedNode.title}"\n` +
              "The user explicitly asked to execute the rooted file as a charter. Its validated contents are loaded below. Follow it directly; do not search for or substitute another charter. All phases are visible, so continue through approved checkpoints as instructed.\n\n" +
              (standingText
                ? `**Standing rules (always apply):**\n${standingText}\n\n`
                : "") +
              (phaseText ||
                "This rooted charter contains no executable instructions. Tell the user it needs content before it can run.") +
              referenceContext.manifest +
              `\n\n${CHARTER_SCHEMA_PREFLIGHT}`;
          }
        } catch (rootedPlaybookError) {
          logger.warn({
            layer: "ai",
            event: "playbook:chat:rooted_injection_failed",
            summary:
              "explicit rooted playbook injection failed — continuing without it",
            error: rootedPlaybookError,
          });
        }
      }

      // INGEST IN FULL (§10 round 5, owner decision 2026-09-30). A charter
      // that names a database with `Ingest in full: [[…]]` gets it — every
      // row, every column, and the tables it links to — in its context, so
      // the model reads the whole profile instead of choosing what to read.
      // Appended to the charter context: part of the system prompt, the
      // same on every request of the turn, cached after the first step.
      if (charterParsedForIngest && charterContext) {
        try {
          const ingested = await buildCharterIngest(session.user.id, charterParsedForIngest);
          if (ingested) {
            charterContext += ingested.text;
            logger.info({
              layer: "ai",
              event: "charter:ingested",
              summary: `ingested ${ingested.tables.length} database(s) in full — ~${ingested.tokens} tokens`,
              attrs: {
                tables: ingested.tables.map((t) => `${t.title}:${t.rows}${t.truncatedAfter !== undefined ? `(cut@${t.truncatedAfter})` : ""}`).join(", "),
                tokens: ingested.tokens,
              },
            });
          }
        } catch (ingestError) {
          logger.warn({
            layer: "ai",
            event: "charter:ingest_failed",
            summary: "charter ingestion failed — continuing without the ingested section",
            error: ingestError,
          });
        }
      }

      // Discovery and execution are mutually exclusive states. Once the
      // ownership-scoped attachment resolves, remove the discovery tool for
      // this turn so weaker models cannot search for the playbook that is
      // already loaded. Generic note search remains available for phase work.
      if (attachedCharterResolved || rootedCharterResolved) {
        // Un-advertised rather than deleted, per the advertisement model
        // above: the model stops being offered it (which is the point — the
        // charter is already loaded), and a stray call from history is a
        // redundant read rather than a hard error.
        advertised.delete("search_charters");
        // System context alone proved insufficient for weaker models: the
        // owner smoke trace showed a correctly injected Active Playbook, yet
        // DeepSeek still opened the rooted note first. Put the validated
        // selection directly on the latest user request as well.
        modelMessages = bindCharterToLatestUserMessage(
          modelMessages,
          attachedPlaybookTitle,
          rootedCharterResolved ? "rooted" : "attached",
        );
      }

      // Rooted-content context: tell the model what this chat is ABOUT, so
      // "this file / the current note / this playbook" resolves to the chat's
      // own subject without the user re-naming it (the "can't you see what I
      // have open?" gap). Skipped when the chat IS the content (full-page chat
      // has its own section) or it's a workflow (workflow section covers it).
      let rootedContentSection = "";
      if (contentId && !isChatContent && !openWorkflowTitle && rootedContentTitle) {
        const readable =
          rootedContentType === "note" || rootedContentType === "folder";
        rootedContentSection = attachedCharterResolved
          ? `\n\nThis chat was opened from **"${rootedContentTitle}"** (a ${rootedContentType ?? "content"}). It is optional working context, NOT the selected charter. The charter attached to the current user message and loaded in "Active Charter" is the procedure to execute. Do not read "${rootedContentTitle}" merely to identify, discover, or understand the charter.` +
            (readable
              ? ` Read the rooted content with read_content (contentId: ${contentId}) only when the user's request or the active charter phase actually requires its contents.`
              : "")
          : rootedCharterResolved
            ? `\n\nThis chat is rooted in **"${rootedContentTitle}"** (a ${rootedContentType ?? "content"}), and the user explicitly asked to execute it as the Active Charter. Its validated instructions are already loaded; do not read or search for another charter.`
            : boundAttachId
              ? `\n\nThis chat is ATTACHED to **"${rootedContentTitle}"** (a ${rootedContentType ?? "content"}) — that is what this conversation is about, and its content is already loaded below under the referenced content (a side chat attaches whatever it lives under). When the user refers to "this file", "this note", "this database", "the current one", etc. without naming it, they mean "${rootedContentTitle}". Do not search for it.` +
                (readable
                  ? ` If the loaded content is truncated, read_content (contentId: ${contentId}) returns the full body.`
                  : "")
              : `\n\nThis chat is rooted in **"${rootedContentTitle}"** (a ${rootedContentType ?? "content"}) — that is what this conversation is about. When the user refers to "this file", "this note", "the current one", "this charter", etc. without naming it, they mean "${rootedContentTitle}".` +
                (readable
                  ? ` Read its content with read_content (contentId: ${contentId}) when you need it.`
                  : "");
      }

      // Resolve the selected custom-instruction context, if any. Sent by
      // the composer's context picker. Ownership-gated; a missing/foreign/
      // deleted id degrades to the base system prompt (returns null).
      let userContextSection = "";
      const contextId: string | null =
        typeof body.contextId === "string" ? body.contextId : null;
      if (contextId) {
        const ctx = await getChatContextBody(session.user.id, contextId);
        if (ctx) {
          userContextSection = `\n\nThe user has set a custom context titled "${ctx.name}". Follow these instructions for how you respond — they take precedence over default tone, but never over safety or the editing rules above:\n\n${ctx.body}`;
        }
      }

      // Side-panel page context (B2): the extension captured what the user is
      // viewing. Untrusted — renderPageContextSection frames it as data, not
      // instructions. Validated defensively (client-supplied) and capped.
      let pageContextSection = "";
      const rawPageContext = body.pageContext;
      if (
        rawPageContext &&
        typeof rawPageContext === "object" &&
        typeof rawPageContext.content === "string" &&
        rawPageContext.content.trim()
      ) {
        pageContextSection = renderPageContextSection({
          title:
            typeof rawPageContext.title === "string" ? rawPageContext.title : null,
          byline: null,
          siteName:
            typeof rawPageContext.siteName === "string"
              ? rawPageContext.siteName
              : null,
          excerpt: null,
          content: rawPageContext.content.slice(0, 100_000),
          quality: "raw",
          scope:
            rawPageContext.scope === "selection" ||
            rawPageContext.scope === "viewport"
              ? rawPageContext.scope
              : "full",
          url: typeof rawPageContext.url === "string" ? rawPageContext.url : "",
          capturedAt: 0,
        });
      }

      // Lightweight current-page hint (url+title) — always present when the panel
      // is on a page, regardless of the attach toggle. Lets the model know WHAT
      // page the user is viewing and read it on demand (the full content is behind
      // its read tool, not pushed unless the user attaches).
      const rawCurrentPage = body.currentPage;
      const currentPageHint =
        rawCurrentPage &&
        typeof rawCurrentPage === "object" &&
        typeof rawCurrentPage.url === "string" &&
        rawCurrentPage.url.trim()
          ? {
              url: rawCurrentPage.url,
              title:
                typeof rawCurrentPage.title === "string" ? rawCurrentPage.title : "",
            }
          : null;
      // The garden doc the user is actively VIEWING (focused content tab) — the
      // internal twin of currentPage. Lets the model resolve "this note/doc"
      // without the user naming it, and read it with read_content(contentId).
      const rawViewedContent = body.viewedContent;
      const viewedContentHint =
        rawViewedContent &&
        typeof rawViewedContent === "object" &&
        typeof rawViewedContent.contentId === "string" &&
        rawViewedContent.contentId.trim()
          ? {
              contentId: rawViewedContent.contentId,
              title:
                typeof rawViewedContent.title === "string"
                  ? rawViewedContent.title
                  : "",
            }
          : null;

      // What an extension viewer says is open beside the chat (the reader:
      // book + chapter, scripture chapter, a paper, the Research search). The
      // user's own app state, but it may quote third-party text — fenced as data.
      const rawViewedReader = body.viewedReader;
      const viewedReaderHint =
        rawViewedReader &&
        typeof rawViewedReader === "object" &&
        typeof rawViewedReader.title === "string" &&
        typeof rawViewedReader.summary === "string" &&
        rawViewedReader.summary.trim()
          ? { title: rawViewedReader.title.slice(0, 300), summary: rawViewedReader.summary.slice(0, 6_000) }
          : null;

      const toolsActive = advertised.size > 0;
      const validatedPlaybookId = attachedCharterResolved
        ? explicitPlaybookId
        : rootedCharterResolved
          ? rootedPlaybookId
          : null;
      const promptCachePolicy = buildPromptCachePolicy({
        providerId: executedVendorId,
        modelId: activeModelId,
        userId: session.user.id,
        toolNames: [...advertised],
        charterId: validatedPlaybookId,
        charterContext,
      });

      // Open the streaming span manually — it outlives this function via
      // streamText's onFinish callback. span.end() / span.fail() will emit
      // with the captured trace_id even after ALS scope exits.
      const streamSpan = startSpan(
        { layer: "ai", name: "chat_stream" },
        {
          attrs: {
            provider: executedVendorId,
            requested_provider: providerId,
            model: activeModelId,
            messages: modelMessages.length,
            tools: advertised.size,
            // S2 debug surface: which tools actually attached, and whether
            // the native search tool made it in (gateway transports may
            // handle provider-defined tools differently than direct).
            tool_names: [...advertised].join(","),
            native_search: isAdvertised("search_web"),
            executed_provider: executedVendorId,
            prompt_cache_enabled: promptCachePolicy.enabled,
            prompt_cache_scope: promptCachePolicy.scope,
            prompt_cache_policy: promptCachePolicy.policyVersion,
          },
          summary: `${executedVendorId}:${activeModelId} streaming`,
        },
      );

      // Capture input messages + mention context to sidecar for replay.
      await spanPayload(streamSpan, "chat_input", {
        messages: modelMessages,
        mentionedContext,
        charterContext,
        attachedCharterResolved,
        rootedCharterResolved,
        charterOutputDirectives,
        outputTarget,
        outputOwnerId,
        outputParentOverride,
        providerId,
        modelId,
        executedProvider: executedVendorId,
        executedModel: activeModelId,
        modelRouteSource,
        temperature: effectiveTemperature,
        maxTokens,
        promptCache: {
          enabled: promptCachePolicy.enabled,
          scope: promptCachePolicy.scope,
          policyVersion: promptCachePolicy.policyVersion,
        },
      });

      // Keyed off the EXECUTED vendor/model (AI 3.4 review fix) — building
      // e.g. anthropic thinking options for an OpenAI-executed turn silently
      // dropped the routed model's reasoning config. Bare id: the catalog
      // stores un-namespaced ids.
      const reasoningProviderOptions = buildProviderOptions(
        executedVendorId,
        executedBareModelId,
        { mechanicalRun: itemIterationBudget != null },
      );
      // OpenAI Responses stores every item server-side while `store` keeps its
      // default of true, and @ai-sdk/openai then replays those items as
      // { type: "item_reference" } instead of the text we hold verbatim in
      // ConversationMessage.parts. Items expire after ~30 days (a key rotation
      // re-scopes the store sooner), after which the reference resolves to
      // nothing and the conversation is permanently unsendable (#193). Keep the
      // request self-contained. Deliberately NOT a buildProviderOptions branch:
      // that function's return doubles as the "this turn had a reasoning
      // config" signal for describeReasoningConfig below, and a storage knob is
      // not a reasoning config.
      // `forceReasoning`: @ai-sdk/openai only knows the o-series and gpt-5 as
      // reasoning models; a newer family (gpt-6) is treated as plain chat —
      // and with `store: false` that means the adapter never asks for
      // `reasoning.encrypted_content`, so reasoning items go back id-only and
      // the prompt cache cannot match anything past the first tool call
      // (plan §10 L1: every gpt-6 run froze there). Forcing it also selects
      // the `developer` system role and drops `temperature`.
      const storageProviderOptions: AIProviderOptions | undefined =
        executedVendorId === "openai"
          ? {
              openai: {
                store: false,
                ...(openaiModelReasons(activeModelId) ? { forceReasoning: true } : {}),
              },
            }
          : undefined;
      const providerOptions = mergeAIProviderOptions(
        reasoningProviderOptions,
        storageProviderOptions,
        promptCachePolicy.providerOptions,
      );

      // Step ceiling in force for this request — hoisted from the stopWhen
      // call so stopWhen, the per-segment diagnostics, and the finish-log
      // events all report the SAME cap (self-describing turns). Formula
      // rationale lives on the stopWhen comment below.
      // Steps this turn has ALREADY spent in earlier requests. A turn is not a
      // request: every client-executed tool (co_browse_*, read_current_page,
      // list_tabs, the browser readers) submits its result from the browser,
      // which opens a new request with a fresh budget. A production turn ran
      // 21 steps against a cap of 7 that way, including eight identical failing
      // calls nothing stopped (2026-09-18). Spending the remainder of the cap
      // rather than the whole cap makes the ceiling mean what it says.
      const stepsAlreadySpent = countTurnSteps(
        (body as { messages?: unknown[] }).messages ?? [],
      );
      // Item runs: `items × (research + deliverables + record) + overhead`
      // (iteration-proposal.ts). With no deliverables this is the old
      // `items × 4 + 8`; a fulfilment run declaring create_docx + update_row
      // gets 6 per item instead of 4 — the two steps its tail actually needs.
      // A charter turn WITHOUT a proposal is a one-item fulfilment run (§9,
      // prod 62ac2b76): the proposal is scope and consent, not the thing
      // that unlocks the budget. One job asked for plainly gets the same
      // cap and reserved tail a proposed one-item run gets.
      const charterTurn =
        itemIterationBudget == null &&
        researchPageBudget == null &&
        (attachedCharterResolved || rootedCharterResolved);
      // ONE PROMPT PER TURN (§10 L2): a bound charter's tools are part of
      // the turn from its FIRST request — `CHARTER_TURN_TOOLS` is what every
      // measured charter run summoned piecemeal, and each summon rewrote the
      // tool list (a full cache flush) and, through activationsFromHistory,
      // the next request's system prompt (wire probe 04:16:55). Added the
      // same way on every request of the turn, so the list and the prompt
      // agree across them.
      if (attachedCharterResolved || rootedCharterResolved) {
        for (const id of CHARTER_TURN_TOOLS) if (id in tools) activated.add(id);
      }
      const rawStepCap =
        itemIterationBudget != null
          ? computeIterationStepCap({
              itemBudget: itemIterationBudget,
              deliverables: itemIterationDeliverables,
              stepsPerItem: itemIterationStepsPerItem,
            })
          : researchPageBudget != null
            ? researchPageBudget * 2 + 4
            : charterTurn
              ? computeIterationStepCap({
                  itemBudget: 1,
                  deliverables: CHARTER_TURN_DELIVERABLES,
                })
              : editableContentId
                ? 8
                : 7;
      // The tail this turn reserves: the run's declared deliverables, or the
      // charter's write tools. Null for plain chat turns (no tail).
      const tailDeliverables: readonly string[] | null =
        itemIterationBudget != null
          ? itemIterationDeliverables
          : charterTurn
            ? CHARTER_TURN_DELIVERABLES
            : null;
      const tailToolsForTurn = tailDeliverables
        ? reservedTailTools(tailDeliverables, {
            record: itemIterationBudget != null,
            extra: charterTurn ? CHARTER_TAIL_EXTRA : [],
          })
        : [];
      // What is left of the turn's cap for THIS request — with a floor, so
      // an approval continuation can still perform the approved action,
      // follow through, and answer (§9: a continuation used to inherit
      // 8 → 3 → 1 and die on the step meant to write the document).
      const stepCap = continuationStepCap({
        rawStepCap,
        stepsAlreadySpent,
        tailDeliverables,
      });
      const stepCapSource: StepCapSource =
        itemIterationBudget != null
          ? "item-iteration"
          : researchPageBudget != null
            ? "research"
            : charterTurn
              ? "charter"
              : editableContentId
                ? "editable"
                : "base";
      const reasoningConfigSummary = describeReasoningConfig(
        executedVendorId,
        reasoningProviderOptions !== undefined,
        itemIterationBudget != null,
      );
      const activeToolCount = advertised.size;

      // Turn start — for the generation-duration shown in the assistant avatar
      // tooltip (attached on `finish` in messageMetadata below). Anchored here so
      // it spans the whole turn (reasoning + tools + text), matching the wall
      // time the user waited.
      const turnStartMs = Date.now();
      // The finish-part metadata blob of THIS request — captured so the
      // server-side persistence path writes the identical self-describing
      // record the client path receives (parity; see messageMetadata).
      let lastFinishMetadata: Record<string, unknown> | null = null;

      // Cache-WRITE tokens (cost metering P1): Anthropic bills cache
      // writes at 1.25× input, but the SDK surfaces them only in
      // providerMetadata — never in normalized usage. Summed across steps
      // here and emitted with the finish usage blob so the pricing
      // calculator sees them. Zero for every other provider (and for
      // Anthropic today — the app sets no cache_control breakpoints —
      // but the plumbing must exist before the pricing formula does).
      let turnCacheWriteTokens = 0;

      // SYSTEM-PROMPT FLAGS READ THE BASE POLICY, NOT SUMMONS. `isAdvertised`
      // includes this turn's summons, restored into every later request from
      // the transcript — so a summon at step 1 rewrote the NEXT request's
      // system prompt, and a changed system prompt is a cold cache for the
      // whole request (plan §10 L1). `isOffered` is the per-request policy
      // (core + live modes + charter binding), the same on every request of
      // a turn. A summoned tool teaches through its own description.
      systemPromptForDiag = buildSystemPrompt({
        scribeSection: isScribeTurn
          ? scribeSection({ ledgerText: scribeLedgerText, launchedFrom })
          : undefined,
        hasImageTools: isOffered("generate_image"),
        hasFlashcardTools: isOffered("list_decks"),
        hasWebSearch: isOffered("search_web"),
        hasCheckpointTool: isOffered("phase_checkpoint"),
        hasBrowserReadTool: isOffered(READ_PAGE_HEADLESS_OR_BROWSER),
        hasTabLauncher: isOffered(OPEN_TAB_AND_READ),
        hasCoBrowseTools: isOffered(CO_BROWSE_OPEN),
        hasReadCurrentPage: isOffered(READ_CURRENT_PAGE),
        hasResearchTools: isOffered("extract_structured"),
        hasListTabs: isOffered(LIST_TABS),
        hasItemIteration: isOffered("propose_item_iteration"),
        hasDatabaseTools: isOffered("describe_database"),
        toolMenu: toolMenu ?? undefined,
        viewedContentHint,
        viewedReaderHint,
        workspaceHint,
        // Runtime identity (v3.1): what this turn is ACTUALLY served by,
        // from live routing — so the model self-identifies from ground
        // truth. Prefer the connection's preset template name (matches
        // the picker: "Moonshot (Kimi)"), then the catalog, then the raw
        // id.
        runtimeProviderName:
          (activeConnection?.presetId
            ? lookupTemplate(activeConnection.presetId)?.name
            : undefined) ??
          lookupTemplate(providerId)?.name ??
          PROVIDER_CATALOG.find((p) => p.id === providerId)?.name ??
          providerId,
        runtimeModelId: activeModelId,
        openWorkflowTitle,
        editableContentId,
        isChatContent,
        chatContentId: isChatContent ? contentId : undefined,
        autoPronounceDefault,
        userContextSection,
        mentionedContext,
        charterContext,
        rootedContentSection,
        outputTargetSection: renderOutputTargetInstruction(outputTarget),
        hasAttachedCharter: attachedCharterResolved,
        checkpointIntegritySection:
          renderPhaseCheckpointGateInstruction(phaseCheckpointGate),
        pageContextSection,
        currentPageHint,
      });

      // CACHE VOLLEY (§10 round 3). The chat engine sends this once while an
      // approval waits, shortly before the provider cache would expire. The
      // transcript was cut at the approval step's start (see `warmOnly` at
      // the body parse), so this prompt is the prefix the continuation will
      // extend, built by the same path. One call, a 16-token reply ceiling,
      // no tool runs, nothing persisted — its only effect is a cache reuse,
      // which refreshes the prefix's lifetime.
      if (warmOnly) {
        const anthropicThinking =
          executedVendorId === "anthropic" &&
          !!(reasoningProviderOptions as { anthropic?: { thinking?: unknown } } | undefined)
            ?.anthropic?.thinking;
        if (anthropicThinking) {
          // A one-token reply is below the thinking budget, and changing the
          // thinking settings would itself invalidate the cached messages.
          logger.info({
            layer: "ai",
            event: "ai:cache_volley",
            summary: "cache volley skipped — Anthropic extended thinking is on",
            attrs: { model: activeModelId, skipped: "thinking" },
          });
          return Response.json({ ok: false, skipped: "thinking" });
        }
        const warmTools = Object.fromEntries(
          Object.entries(tools).map(([name, t]) => [
            name,
            { ...(t as Record<string, unknown>), execute: undefined },
          ]),
        ) as typeof tools;
        const warmMessages =
          executedVendorId === "openai"
            ? stripOpenAIItemIdsFromModelMessages(modelMessages)
            : executedVendorId === "anthropic"
              ? withAnthropicCacheBreakpoint(modelMessages)
              : modelMessages;
        try {
          const warm = await generateText({
            model: wrappedModel,
            system: systemPromptForDiag,
            messages: warmMessages,
            tools: toolsActive ? warmTools : undefined,
            activeTools: toolsActive ? [...advertised, ...activated] : undefined,
            toolChoice: toolsActive ? "auto" : undefined,
            maxOutputTokens: 16,
            ...(providerOptions && { providerOptions }),
          });
          const cacheCreation = (
            warm.providerMetadata as { anthropic?: { cacheCreationInputTokens?: unknown } } | undefined
          )?.anthropic?.cacheCreationInputTokens;
          const cost = computeTurnCost(
            {
              inputTokens: warm.usage.inputTokens ?? 0,
              outputTokens: warm.usage.outputTokens ?? 0,
              cachedInputTokens: warm.usage.cachedInputTokens ?? 0,
              cacheWriteTokens: typeof cacheCreation === "number" ? cacheCreation : 0,
            },
            activeModelId,
            executedVendorId,
          );
          logger.info({
            layer: "ai",
            event: "ai:cache_volley",
            summary: `cache volley — ${warm.usage.cachedInputTokens ?? 0} of ${warm.usage.inputTokens ?? 0} input tokens served from cache`,
            attrs: {
              model: activeModelId,
              input_tokens: warm.usage.inputTokens ?? 0,
              cached_input_tokens: warm.usage.cachedInputTokens ?? 0,
              cost_usd: cost?.usd ?? -1,
            },
          });
          return Response.json({
            ok: true,
            inputTokens: warm.usage.inputTokens ?? 0,
            cachedInputTokens: warm.usage.cachedInputTokens ?? 0,
            costUsd: cost?.usd ?? null,
          });
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "ai:cache_volley",
            summary: "cache volley failed — the continuation will simply start cold",
            attrs: { model: activeModelId },
            error,
          });
          return Response.json({ ok: false });
        }
      }

      const result = streamText({
        model: wrappedModel,
        messages: modelMessages,
        tools: toolsActive ? tools : undefined,
        // Advertisement, not availability: only these schemas are serialized,
        // but every tool in `tools` above remains executable. See the
        // `advertised` set at assembly for why the difference matters.
        activeTools: toolsActive ? [...advertised] : undefined,
        toolChoice: toolsActive ? "auto" : undefined,
        // Spelling is not a capability question. The id namespace mixes
        // camelCase (`create_note`) with snake_case (`query_database`), so a
        // model settled into one convention emits the other and the SDK
        // answers `NoSuchToolError`. Resolve the rename and let the call
        // stand; anything beyond case/separators stays an honest error,
        // because guessing which tool was meant can run the wrong one.
        experimental_repairToolCall: async ({ toolCall, error }) => {
          if (NoSuchToolError.isInstance(error)) {
            const resolved = resolveToolNameAlias(
              toolCall.toolName,
              Object.keys(tools),
            );
            if (!resolved) return null;
            logger.info({
              layer: "ai",
              event: "tools:name_repaired",
              summary: "tool call repaired to its real id",
              attrs: { called: toolCall.toolName, resolved },
            });
            return { ...toolCall, toolName: resolved };
          }
          // Arguments that are not valid JSON die before any schema sees
          // them, so no amount of schema leniency catches this one: an
          // unquoted bare word where a value belongs (`{"budget": large}`,
          // production 2026-09-18) took a whole database read with it.
          // Quoting it is conservative — a field whose type then disagrees
          // is still rejected by its own schema.
          const repairedInput = repairToolInputJson(toolCall.input);
          if (!repairedInput) return null;
          logger.info({
            layer: "ai",
            event: "tools:input_json_repaired",
            summary: "unparseable tool arguments repaired",
            attrs: { tool: toolCall.toolName },
          });
          return { ...toolCall, input: repairedInput };
        },
        // Reasoning opt-in for Anthropic + Google (Session 6). Undefined
        // for OpenAI o-series (reasoning is automatic) and non-reasoning
        // chat models.
        ...(providerOptions && {
          providerOptions,
        }),
        // Allow up to 8 model turns for multi-step tool workflows.
        // Editor tools may need: read → plan → diff → diff → diff → finish + final text.
        // Flashcard workflows can chain: list_decks → propose_deck (parent)
        //   → propose_deck (child) → propose_cards → final text = 5 steps,
        //   with headroom for an optional search_decks or get_deck call.
        // Base chat (no flashcards, no document) typically needs 2-3 steps.
        // Agentic Browsing Phase 1 (P1-c): in a research run the step cap is
        // DERIVED from the approved page budget (budget×2 + overhead for
        // extract/synthesis), so a run sized for N pages always has the steps to
        // finish N pages. The page budget is the depth lever; this is the safety
        // ceiling that follows it. Outside a research run, the normal 7/8 cap.
        // Item runs: each item ≈ read + record (+ optional re-read); +8
        // overhead for list_tabs / propose / roll-up create_note /
        // record_iteration_findings. The client item budget is the true
        // limiter (soft-stops new items); this ceiling must not cut off
        // before it. Cap value + provenance hoisted above (stepCap /
        // stepCapSource) so diagnostics report the same number.
        stopWhen: stepCountIs(stepCap),
        // FINAL-STEP RESERVATION (D1, owner report 2026-09-10). `stopWhen` is
        // a guillotine, not a budget: it cuts AFTER the step boundary, so a
        // turn whose last step emitted tool calls ends holding tool results
        // with NO text and the user sees an empty assistant message. That is
        // what happened to the "charter database" turn — 8/8 steps, 264k
        // tokens, `step-cap-hit` logged server-side, nothing rendered.
        //
        // Forcing `toolChoice: "none"` on the last allowed step makes the
        // model answer with what it has: what it tried, what it found, what
        // it still needs. A turn can run out of steps; it can never run out
        // of steps SILENTLY. The cost is one tool step at the ceiling, which
        // was never going to produce a usable answer anyway.
        //
        // The nudge is not optional. A model whose tools vanish without
        // explanation tends to narrate success it never achieved ("I've
        // added the columns") — a confabulated answer is strictly worse
        // than the silence this fixes. Telling it the loop is over makes
        // the honest report the only available move.
        prepareStep: ({ stepNumber, messages: undeliveredStepMessages }) => {
          // Image-bearing results made IN this request (view_image runs on the
          // server) reach the model as images too — the same pass as the
          // transcript's, idempotent on what it already rewrote (D14).
          const rawStepMessages = deliverScreenCaptures(undeliveredStepMessages, screenMode);
          // One spelling for a tool call whether it was made in this request
          // or resent from the transcript: the SDK's in-request messages
          // carry `openai.itemId` (sent inline as `id`), the transcript has
          // it stripped, and the provider cache saw two different items
          // (plan §10 L1, wire probe 04:17:42). Reasoning keeps its id.
          // Anthropic caches only up to a marked breakpoint: the last message
          // of every step is marked, so each step reads the previous one's
          // prefix and writes its own (§10 round 3 — Claude was never cached).
          const stepMessages =
            executedVendorId === "openai"
              ? stripOpenAIItemIdsFromModelMessages(rawStepMessages)
              : executedVendorId === "anthropic"
                ? withAnthropicCacheBreakpoint(rawStepMessages)
                : rawStepMessages;
          // Summoned tools enter here: `activated` grew during the previous
          // step's tool execution, and this is the only place a step's
          // advertised set can be widened. Returned every step (not just when
          // something was summoned) so the set is stated by one rule rather
          // than inherited sometimes and overridden others.
          const stepActiveTools = toolsActive
            ? [...advertised, ...activated]
            : undefined;
          // Prompt-prefix diagnostic (ITERATION-RUN-HARNESS-FIXES §8), opt-in
          // via AI_PROMPT_PREFIX_DIAG=1: names the first chunk where this
          // step's prompt stops matching the previous one — the provider
          // cache matches only that far. Prod ecf1d0e5 froze at 27k tokens.
          if (process.env.AI_PROMPT_PREFIX_DIAG === "1") {
            try {
              const serialized = serializePromptForDiag({
                system: systemPromptForDiag,
                toolNames: stepActiveTools ?? Object.keys(tools),
                messages: stepMessages,
              });
              const fingerprint = fingerprintPrompt(serialized);
              const diagKey = conversationIdForAssoc ?? contentId ?? "anon";
              const prev = promptPrefixDiagState.get(diagKey);
              if (prev) {
                const divergence = findPrefixDivergence(prev.fingerprint, fingerprint);
                logger.info({
                  layer: "ai",
                  event: "ai:prompt_prefix",
                  summary: divergence
                    ? `prompt prefix diverges after ~${divergence.sharedTokensApprox} tokens (chunk ${divergence.chunkIndex})`
                    : "prompt prefix stable — grew or unchanged",
                  attrs: {
                    conversation_id: diagKey,
                    step: stepNumber,
                    request_started_at: new Date(turnStartMs).toISOString(),
                    prev_request_started_at: prev.requestStartedAt,
                    same_request: prev.requestStartedAt === new Date(turnStartMs).toISOString(),
                    prompt_chars: serialized.length,
                    prev_prompt_chars: prev.serialized.length,
                    ...(divergence
                      ? {
                          offset: divergence.offset,
                          prev_excerpt: excerptAt(prev.serialized, divergence.offset),
                          curr_excerpt: excerptAt(serialized, divergence.offset),
                        }
                      : {}),
                  },
                });
              }
              promptPrefixDiagState.set(diagKey, {
                fingerprint,
                serialized,
                requestStartedAt: new Date(turnStartMs).toISOString(),
              });
              if (promptPrefixDiagState.size > 20) {
                const oldest = promptPrefixDiagState.keys().next().value;
                if (oldest !== undefined) promptPrefixDiagState.delete(oldest);
              }
            } catch {
              // Diagnostic only — never touches the step.
            }
          }
          if (stepNumber < stepCap - 1) {
            if (!tailDeliverables) {
              tailGate.active = false;
              tailGate.notice = null;
              return { activeTools: stepActiveTools, messages: stepMessages };
            }
            // DELIVERABLE-TAIL RESERVATION (plan §6b, prod 5e5b739d): the
            // final-step rule generalised. The last `tail` steps of an item
            // run — or of a charter turn (§9) — keep only the deliverables
            // + record/close tools callable, so research physically cannot
            // consume them — and every step tells the model where it
            // stands, since a budget it cannot see is a budget it cannot
            // plan against.
            const remaining = stepCap - stepNumber;
            const tail = reservedTailSize(tailDeliverables);
            const inTail = remaining <= tail + 1; // +1: the text-only last step
            // The list stays whole; the tail is enforced when a tool runs
            // (tailGate, §10 L2) so the cached prefix survives the tail.
            tailGate.active = inTail;
            tailGate.allowed = tailToolsForTurn;
            tailGate.remaining = remaining;
            if (inTail) stepsTracker.tailReservedSteps += 1;
            // The budget line for the step AFTER this one, carried on this
            // step's first tool result (see the tool wrapper) — never a
            // trailing message: the prompt must only grow (§10 round 3).
            tailGate.notice = stepsRemainingNotice({
              stepNumber: stepNumber + 1,
              stepCap,
              deliverables: tailDeliverables,
              tailTools: tailToolsForTurn,
            });
            tailGate.noticeStep = stepNumber;
            return { activeTools: stepActiveTools, messages: stepMessages };
          }
          stepsTracker.finalStepReserved = true;
          return {
            activeTools: stepActiveTools,
            toolChoice: "none" as const,
            messages: [
              ...stepMessages,
              {
                role: "user" as const,
                content:
                  `[Harness notice — not from the user. This turn has used all ${stepCap} of its tool steps, so no further tool calls are possible. ` +
                  "Answer NOW in plain prose with what you actually have. State what you were trying to do, what you found, and what is still missing or blocked. " +
                  "Do NOT claim any action succeeded unless a tool result above confirms it. If you were mid-task, say so and name the ONE thing you need from the user to finish — a specific id, a name, or a decision.]",
              },
            ],
          };
        },
        system: systemPromptForDiag,
        onStepFinish: (step) => {
          // Tokens-per-phase accumulator (v3.1 R5) — cheap, never throws.
          const stepUsage = (
            step as {
              usage?: {
                totalTokens?: number;
                inputTokens?: number;
                outputTokens?: number;
                cachedInputTokens?: number;
              };
            }
          ).usage;
          runTokenCounter.total += stepUsage?.totalTokens ?? 0;
          runTokenCounter.input += stepUsage?.inputTokens ?? 0;
          runTokenCounter.output += stepUsage?.outputTokens ?? 0;
          runTokenCounter.cachedInput += stepUsage?.cachedInputTokens ?? 0;
          if ((stepUsage?.inputTokens ?? 0) > runTokenCounter.maxStepInput) {
            runTokenCounter.maxStepInput = stepUsage?.inputTokens ?? 0;
            runTokenCounter.maxStepCachedInput = stepUsage?.cachedInputTokens ?? 0;
          }
          const cacheCreation = (
            step as {
              providerMetadata?: {
                anthropic?: { cacheCreationInputTokens?: unknown };
              };
            }
          ).providerMetadata?.anthropic?.cacheCreationInputTokens;
          if (typeof cacheCreation === "number" && Number.isFinite(cacheCreation)) {
            turnCacheWriteTokens += cacheCreation;
          }
          // Step tracking for the segment record (self-describing turns).
          stepsTracker.used += 1;
          if (stepsTracker.summaries.length < MAX_STEP_SUMMARIES) {
            stepsTracker.summaries.push({
              finishReason:
                typeof step.finishReason === "string"
                  ? step.finishReason
                  : null,
              tools: (step.toolCalls ?? []).map((call) => call.toolName),
              outputTokens: stepUsage?.outputTokens ?? null,
              // Per-step context (not the segment sum) — the number the
              // chat meter's step chain shows. See TurnStepSummary.
              inputTokens: stepUsage?.inputTokens ?? null,
              cachedInputTokens: stepUsage?.cachedInputTokens ?? null,
              // Provider-run calls (native search) are billed per call and
              // share `search_web` with the app-run backend (§10 L4a).
              ...(() => {
                const providerTools = (step.toolCalls ?? [])
                  .filter((call) => (call as { providerExecuted?: boolean }).providerExecuted === true)
                  .map((call) => call.toolName);
                return providerTools.length > 0 ? { providerTools } : {};
              })(),
            });
          } else {
            stepsTracker.truncated += 1;
          }
          // A checkpoint approval may only surface after the current phase's
          // runtime-verifiable research/reference requirements completed.
          // This includes provider-native search because it is represented in
          // the SDK step's tool calls/results just like app-executed tools.
          recordCompletedPhaseTools(
            phaseCheckpointGate,
            step.toolCalls,
            step.toolResults,
          );
          // Tool-call auto-association interceptor (Session 4b).
          // After each model step, scan the step's tool calls for any
          // content-id-bearing args (per the CONTENT_ID_TOOL_ARGS
          // annotation) and upsert an `auto` association. Fire-and-forget,
          // idempotent, LRU-capped inside the service — a failure here
          // must never disturb the stream.
          if (!conversationIdForAssoc) return;
          const ids = new Set<string>();
          for (const call of step.toolCalls ?? []) {
            for (const id of extractContentIdsFromToolCall(
              call.toolName,
              call.input,
            )) {
              ids.add(id);
            }
          }
          if (ids.size === 0) return;
          void Promise.all(
            Array.from(ids).map((cid) =>
              addAutoAssociation(
                session.user.id,
                conversationIdForAssoc,
                cid,
                "tool-call",
              ).catch(() => null),
            ),
          );
        },
        onFinish: async (finishEvent) => {
          // Token usage / finish reason live on the finishEvent shape. The
          // structure varies slightly across AI SDK versions; we read fields
          // defensively to avoid the span ending with bad attrs.
          const usage = (
            finishEvent as {
              usage?: PromptCacheUsageLike & {
                outputTokens?: number;
                totalTokens?: number;
              };
            }
          ).usage;
          const finishReason = (finishEvent as { finishReason?: string }).finishReason;
          if (usage?.inputTokens !== undefined) streamSpan.attr("input_tokens", usage.inputTokens);
          if (usage?.outputTokens !== undefined) streamSpan.attr("output_tokens", usage.outputTokens);
          if (usage?.totalTokens !== undefined) streamSpan.attr("total_tokens", usage.totalTokens);
          const cacheUsage = summarizePromptCacheUsage(usage);
          streamSpan.attr("cache_read_tokens", cacheUsage.cacheReadTokens);
          streamSpan.attr("cache_write_tokens", cacheUsage.cacheWriteTokens);
          streamSpan.attr("cache_uncached_tokens", cacheUsage.noCacheTokens);
          streamSpan.attr(
            "cache_hit_rate",
            Number(cacheUsage.hitRate.toFixed(4)),
          );
          if (finishReason) streamSpan.attr("finish_reason", finishReason);
          // Harness-decision attrs (self-describing turns): the span is the
          // server-side ground truth even when the client never persists.
          streamSpan.attr("steps_used", stepsTracker.used);
          streamSpan.attr("step_cap", stepCap);
          streamSpan.attr("cap_source", stepCapSource);
          if (finishReason === "length") {
            logger.warn({
              layer: "ai",
              event: "turn:truncated_output",
              summary: `turn hit the output-token ceiling (${maxTokens ?? "provider default"}, ${maxTokensSource})`,
              attrs: {
                conversation_id: conversationIdForAssoc ?? null,
                model: activeModelId,
                steps_used: stepsTracker.used,
                max_output_tokens: maxTokens ?? null,
              },
            });
          }
          if (
            stepsTracker.used >= stepCap &&
            (finishReason === "tool-calls" || stepsTracker.finalStepReserved)
          ) {
            logger.warn({
              layer: "ai",
              event: "turn:step_cap_hit",
              summary: `turn used all ${stepCap} steps (${stepCapSource}) — harness ended the loop${stepsTracker.finalStepReserved ? " after reserving the final step for a text answer" : " while the model still wanted tools"}`,
              attrs: {
                conversation_id: conversationIdForAssoc ?? null,
                model: activeModelId,
                step_cap: stepCap,
                cap_source: stepCapSource,
              },
            });
          }
          // Capture the full finish event to sidecar for replay.
          await spanPayload(streamSpan, "chat_finish", finishEvent);
          streamSpan.end("ok");
        },
        onError: ({ error }) => {
          streamSpan.fail(error);
          // "Tool 'web_search_preview' is not supported with gpt-4." — leave
          // the hosted search off for that model from the next request on.
          const rejectedModel = noteNativeSearchRejection(
            executedVendorId,
            error instanceof Error ? error.message : String(error),
          );
          if (rejectedModel) {
            logger.warn({
              layer: "ai",
              event: "ai:native_search_rejected",
              summary: `${executedVendorId} rejected hosted web search for ${rejectedModel} — off for this model from now on`,
              attrs: { vendor: executedVendorId, model: rejectedModel },
            });
          }
        },
      });

      // Forward `reasoning` parts to the client. Without this opt-in,
      // AI SDK v6 strips them — Anthropic extended thinking, OpenAI
      // o-series, and Google thinking-* models all emit reasoning that
      // we want the ReasoningRouter to render. Session 6.
      //
      // Also forward token usage + finish reason via `messageMetadata`,
      // which AI SDK v6 surfaces on `UIMessage.metadata` on the client.
      // The client's persist-on-finish path forwards it to the message
      // row, which the per-Connection usage meters read back for $
      // figures. Without this hop, telemetry is request-counts-only.
      // Detach-resilience (AI v3 core S1): consume the stream server-side so
      // the tool loop, onFinish, and persistence complete even if the client
      // disconnects mid-run (navigation, tab close, workspace swap). The UI
      // response below tees off the same stream — this does not starve it.
      void result.consumeStream();

      // Resumable tee (AI 3.3): pipe a tee'd copy of the SSE output into
      // Redis for replay. The AI SDK tees internally — this neither
      // consumes the response stream nor competes with consumeStream()
      // above. Undefined when the gate is off ⇒ nothing changes.
      const teeToResumable =
        resumableStreamId && conversationIdForAssoc
          ? ({ stream }: { stream: ReadableStream<string> }) => {
              const streamContext = getStreamContext();
              if (!streamContext) return;
              // Association first so the mapping exists by the time the
              // first chunks land in Redis.
              void associateStream(
                session.user.id,
                conversationIdForAssoc,
                resumableStreamId,
              );
              void streamContext
                .createNewResumableStream(resumableStreamId, () => stream)
                .catch((error) => {
                  logger.warn({
                    layer: "ai",
                    event: "resumable:tee_failed",
                    summary:
                      "resumable stream tee failed — turn continues non-resumable",
                    error,
                  });
                });
            }
          : undefined;

      return result.toUIMessageStreamResponse({
        consumeSseStream: teeToResumable,
        // Continuation awareness (smoke #4 root cause): approval resumes
        // execute tools whose invocation lives in the LAST assistant
        // message of the incoming history. Without originalMessages the
        // stream starts a fresh message, the tool-result chunk finds no
        // matching invocation, and the response pipe dies mid-stream
        // (AI_UIMessageStreamError → browser "network error").
        originalMessages: repairedMessages,
        sendReasoning: true,
        // A provider's own error can name our account (balance, key). On an
        // included turn the user gets a plain line; the real one is logged.
        ...(includedTurn && {
          onError: (error: unknown) =>
            APICallError.isInstance(error) || RetryError.isInstance(error)
              ? "Scribe couldn't reach its model. Try again in a minute."
              : error instanceof Error
                ? error.message
                : String(error),
        }),
        onFinish: async ({ responseMessage, isAborted }) => {
          // Phantom-resume guard (owner smoke 2026-09-04): the turn is over
          // on EVERY path through here — clear the resumable association so
          // later visits never re-attach to a stream with no live writer
          // (a Stopped turn's buffer has no completion marker; attaching to
          // it hangs the client in "thinking" until the key's 1h TTL).
          if (resumableStreamId && conversationIdForAssoc) {
            void clearActiveStream(
              session.user.id,
              conversationIdForAssoc,
              resumableStreamId,
            );
          }
          // Server-side turn persistence + approval notification (S1). Only
          // turns bound to a Conversation entity persist here; ephemeral
          // surfaces keep their existing client-side persist path.
          if (isAborted || !conversationIdForAssoc) return;

          const rawParts = responseMessage.parts as Array<
            Record<string, unknown>
          >;

          try {
            const textCache = rawParts
              .filter((p) => p.type === "text" && typeof p.text === "string")
              .map((p) => p.text as string)
              .join("\n");
            // Empty/absent ids reach here on some continuation shapes —
            // "" is not a valid uuid and was failing EVERY server persist
            // silently (found in smoke #4's server log). Omit → DB
            // generates.
            // Fresh turns carry AI-SDK nanoid ids (not uuids) — the CLIENT
            // owns their persistence (create + continuation PATCH). Server
            // create/update only applies to uuid ids, i.e. messages loaded
            // from history whose client id IS the DB row id.
            const isUuid =
              typeof responseMessage.id === "string" &&
              /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                responseMessage.id,
              );
            if (isUuid) {
            const messageId = responseMessage.id;
            await appendMessage(session.user.id, conversationIdForAssoc, {
              id: messageId,
              role: "assistant",
              providerId: executedVendorId,
              modelId: activeModelId,
              parts: responseMessage.parts,
              textCache: textCache || null,
              // Persist the turn's model-route stamp (AI 3.4) — this is the
              // only durable record for server-persisted turns (the client
              // path forwards its own metadata; this path used to write
              // null, leaving those turns permanently unattributed).
              metadata: {
                modelRoute: resolvedModelRoute,
                ...(modelRouteNotices.length > 0
                  ? { modelRouteNotices }
                  : {}),
                // Parity with the client path (self-describing turns): the
                // finish-part blob carries usage / durationMs / finishReason
                // / the segment record for THIS request.
                ...(lastFinishMetadata ?? {}),
              },
              parentId: null,
            });
            }
          } catch (error) {
            if ((error as { code?: string }).code === "P2002") {
              // The row exists (client persisted the pre-approval half).
              // A continuation carries NEW parts under the SAME id — update
              // the row so post-approval content isn't lost.
              try {
                await prisma.conversationMessage.updateMany({
                  where: {
                    id: responseMessage.id,
                    conversation: {
                      id: conversationIdForAssoc,
                      ownerId: session.user.id,
                      ...OWNER_CONVERSATION,
                    },
                  },
                  data: {
                    parts: responseMessage.parts as unknown as Prisma.InputJsonValue,
                  },
                });
              } catch {
                /* best-effort — client copy remains authoritative */
              }
            } else {
              logger.error({
                layer: "ai",
                event: "chat:server_persist:failed",
                summary: "server-side assistant turn persistence failed",
                error,
              });
            }
          }

          // Notification rule (owner, 2026-07-17): approval-requested is a
          // notify trigger; run-finish notification arrives with playbook
          // run semantics in S4. collapseKey coalesces repeated pauses in
          // one conversation; subject enables mark-read-on-view later.
          const pausedTools = rawParts
            .filter((p) => p.state === "approval-requested")
            .map((p) =>
              typeof p.type === "string" && p.type.startsWith("tool-")
                ? p.type.slice(5)
                : "a tool",
            );
          if (pausedTools.length > 0) {
            await publishEvent(prisma, {
              kind: "ai.notify",
              actorType: "ai",
              actorLabel: "Assistant",
              subjectType: "conversation",
              subjectId: conversationIdForAssoc,
              payload: {
                title: "Approval needed",
                body: `The assistant paused and needs your approval to run: ${pausedTools.join(", ")}.`.slice(
                  0,
                  1000,
                ),
                conversationId: conversationIdForAssoc,
              },
              recipients: [
                {
                  userId: session.user.id,
                  collapseKey: `ai-approval:${conversationIdForAssoc}`,
                },
              ],
            }).catch(() => null);
          }
        },
        messageMetadata: ({ part }) => {
          // The turn's resolved model route (AI 3.4) — attached at `start`
          // so the client can render the inline switch line before the first
          // token, and REPEATED on `finish` so it survives to persistence
          // regardless of how the SDK merges start/finish metadata. Any
          // fall-through notices ride alongside.
          const routeMeta = {
            modelRoute: resolvedModelRoute,
            ...(modelRouteNotices.length > 0 ? { modelRouteNotices } : {}),
          };
          if (part.type === "start") {
            return routeMeta;
          }
          if (part.type === "finish") {
            // The request's segment record (self-describing turns): what cap
            // was in force, how close the model came, and which ceilings
            // applied. FIXED SHAPE — the SDK deep-merges metadata across a
            // turn's requests in client memory, so an omitted key would
            // silently inherit the previous request's value.
            const segment: TurnSegment = {
              startedAt: new Date(turnStartMs).toISOString(),
              finishReason: part.finishReason ?? null,
              usage: {
                inputTokens: part.totalUsage?.inputTokens ?? 0,
                outputTokens: part.totalUsage?.outputTokens ?? 0,
                totalTokens: part.totalUsage?.totalTokens ?? 0,
                reasoningTokens: part.totalUsage?.reasoningTokens ?? 0,
                cachedInputTokens: part.totalUsage?.cachedInputTokens ?? 0,
              },
              durationMs: Date.now() - turnStartMs,
              stepsUsed: stepsTracker.used,
              stepCap,
              capSource: stepCapSource,
              steps: stepsTracker.summaries,
              stepsTruncated: stepsTracker.truncated,
              maxOutputTokens: maxTokens ?? null,
              maxTokensSource,
              reasoningConfig: reasoningConfigSummary,
              toolCount: activeToolCount,
              finalStepReserved: stepsTracker.finalStepReserved,
              // Measured fixed cost for the context ledger (CONTEXT-WINDOW-
              // EDITOR-PLAN §6): the prompt as built for this request, its
              // dynamic sections, and the advertised tool definitions.
              promptChars: systemPromptForDiag.length,
              promptBreakdown: {
                charter: charterContext.length,
                mentions: mentionedContext.length,
                rooted: rootedContentSection.length,
                page: pageContextSection.length,
                userContext: userContextSection.length,
              },
              toolDefinitionChars: measureToolDefinitionChars(
                tools as Record<string, unknown>,
                advertised,
              ),
            };
            const finishMeta = {
              ...routeMeta,
              usage: {
                inputTokens: part.totalUsage?.inputTokens,
                outputTokens: part.totalUsage?.outputTokens,
                totalTokens: part.totalUsage?.totalTokens,
                // Reasoning + provider-cache detail (DeepSeek/OpenAI report
                // these; DeepSeek's context cache is automatic and this is
                // the only place its hit rate becomes visible to the user).
                reasoningTokens: part.totalUsage?.reasoningTokens,
                cachedInputTokens: part.totalUsage?.cachedInputTokens,
                // Anthropic cache writes (providerMetadata-only; summed in
                // onStepFinish above). Omitted when zero.
                ...(turnCacheWriteTokens > 0
                  ? { cacheWriteTokens: turnCacheWriteTokens }
                  : {}),
              },
              // Generation wall time for the avatar tooltip (persisted with the
              // message, so it survives reload alongside usage).
              durationMs: segment.durationMs,
              finishReason: part.finishReason,
              segment,
            };
            lastFinishMetadata = finishMeta;
            return finishMeta;
          }
          return undefined;
        },
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message === "Authentication required"
      ) {
        return Response.json(
          {
            success: false,
            error: {
              code: "UNAUTHORIZED",
              message: "Authentication required",
            },
          },
          { status: 401 }
        );
      }

      // Strict BYOK: the resolver throws this when a user lacks a stored
      // key for the requested provider and Gateway is not opt-in. The
      // client matches on `code: "BYOK_REQUIRED"` to show a "Set up API
      // key" call-to-action.
      if (error instanceof BYOKRequiredError) {
        return Response.json(
          {
            success: false,
            error: {
              code: "BYOK_REQUIRED",
              message: error.message,
              providerId: error.providerId,
            },
          },
          { status: 402 },
        );
      }

      logger.error({
        layer: "ai",
        event: "chat:caught",
        summary: "chat setup failed — 500",
        error,
      });
      return Response.json(
        {
          success: false,
          error: { code: "SERVER_ERROR", message: "Chat request failed" },
        },
        { status: 500 }
      );
    }
  });
}

/** Providers whose AI-SDK integration accepts native PDF document parts. */
const PDF_NATIVE_PROVIDERS = new Set(["anthropic", "google"]);

/**
 * Resolve attachment file parts for the active model (Session 5b fix).
 *
 * The client persists attachments as file parts (a clean chip), stashing
 * server-extracted text in `providerMetadata.app.text` for non-image
 * types. Here we adapt each user message for the model:
 *   - images → kept for a vision model; for one that can't see, the text
 *     read from them on the user's device is inlined instead (D18);
 *   - PDFs → kept for Anthropic/Google (native document parts), else the
 *     extracted text is inlined and the part dropped;
 *   - other files (txt/md/csv/json) → always inlined as text.
 *
 * The `app` provider-metadata is stripped from kept parts so it never
 * reaches the upstream provider. The original (displayed/persisted)
 * messages are untouched — only this model-bound copy is rewritten.
 */
function resolveAttachmentsForModel(
  messages: unknown[],
  providerId: string,
  audioCapable: boolean,
  visionCapable: boolean,
): unknown[] {
  const nativePdf = PDF_NATIVE_PROVIDERS.has(providerId);

  const stripAppMeta = (part: Record<string, unknown>) => {
    if (!part.providerMetadata) return part;
    const { app: _app, ...rest } = part.providerMetadata as Record<
      string,
      unknown
    >;
    return Object.keys(rest).length > 0
      ? { ...part, providerMetadata: rest }
      : (() => {
          const { providerMetadata: _pm, ...partRest } = part;
          return partRest;
        })();
  };

  return messages.map((raw) => {
    const m = raw as { role?: string; parts?: unknown };
    if (m.role !== "user" || !Array.isArray(m.parts)) return raw;

    const kept: unknown[] = [];
    const inlined: string[] = [];
    // D18: number a message's images for a model that can't see them, in
    // attachment order — pasted screenshots all share the name image.png.
    const imageTotal = (m.parts as Array<Record<string, unknown>>).filter(
      (x) => x?.type === "file" && typeof x.mediaType === "string" && x.mediaType.startsWith("image/"),
    ).length;
    let imageIndex = 0;

    for (const p of m.parts as Array<Record<string, unknown>>) {
      if (p?.type !== "file") {
        kept.push(p);
        continue;
      }
      const mediaType = typeof p.mediaType === "string" ? p.mediaType : "";
      const filename = typeof p.filename === "string" ? p.filename : "file";
      const appText = (
        (p.providerMetadata as Record<string, Record<string, unknown>>)?.app
          ?.text as string | undefined
      )?.toString();

      const isImage = mediaType.startsWith("image/");
      const isPdf = mediaType === "application/pdf";
      const isAudio = mediaType.startsWith("audio/");

      // D18: a model that can't see gets the image's TEXT, read on the user's
      // device at attach time, labelled with how it was read and what to
      // doubt. Never the image part — a text-only provider rejects it or
      // drops it silently.
      if (isImage && !visionCapable) {
        imageIndex += 1;
        const appMeta = (p.providerMetadata as Record<string, Record<string, unknown>> | undefined)?.app;
        let profile: OcrExtractionProfile | null = null;
        try {
          profile = typeof appMeta?.ocrExtraction === "string" ? (JSON.parse(appMeta.ocrExtraction) as OcrExtractionProfile) : null;
        } catch {
          profile = null;
        }
        inlined.push(
          ocrAttachmentBlock(filename, typeof appMeta?.ocrText === "string" ? appMeta.ocrText : "", profile, {
            index: imageIndex,
            total: imageTotal,
          }),
        );
        continue;
      }

      if (isImage || (isPdf && nativePdf) || (isAudio && audioCapable)) {
        kept.push(stripAppMeta(p));
      } else if (isAudio) {
        // Audio but the model can't hear it — tell the model so it can ask the
        // user to switch to an audio-input model rather than silently ignoring.
        inlined.push(
          `[Attached audio: ${filename} — the selected model can't process audio. Ask the user to switch to an audio-input model.]`,
        );
      } else {
        inlined.push(
          appText
            ? `[Attached file: ${filename}]\n${appText}`
            : `[Attached file: ${filename} — content unavailable]`,
        );
      }
    }

    if (inlined.length === 0) return { ...m, parts: kept };

    const suffix = inlined.join("\n\n");
    const merged = [...kept];
    const textPart = merged.find(
      (x) => (x as Record<string, unknown>)?.type === "text",
    ) as { text?: string } | undefined;
    if (textPart) {
      textPart.text = `${textPart.text ?? ""}\n\n${suffix}`.trim();
    } else {
      merged.unshift({ type: "text", text: suffix });
    }
    return { ...m, parts: merged };
  });
}

/**
 * GET /api/ai/chat — re-attach to an in-flight stream (AI 3.3).
 *
 * useChat's reconnectToStream issues a GET here; the client transport's
 * prepareReconnectToStreamRequest puts the persistent conversationId in
 * the query (the useChat id is the surface-scoped conversationKey,
 * which the server doesn't know). Authorization is the association key
 * itself — lookups are scoped to the caller's userId, so a guessed
 * conversationId can never reach another owner's stream.
 *
 * Every quiet path returns 204: the transport treats 204 as "nothing to
 * resume" and ANY non-OK status as an error surfaced to onError, so
 * ordinary absence must never 4xx/5xx here.
 */
export async function GET(request: Request) {
  try {
    const session = await requireAuth();

    const conversationId = new URL(request.url).searchParams.get(
      "conversationId",
    );
    if (!conversationId || !isResumableConfigured()) {
      return new Response(null, { status: 204 });
    }

    // Same gate as the POST tee: toggle off ⇒ zero Redis traffic.
    const userSettings = await getUserSettings(session.user.id);
    if (userSettings.ai?.resumableStreams === false) {
      return new Response(null, { status: 204 });
    }

    const streamContext = getStreamContext();
    if (!streamContext) return new Response(null, { status: 204 });

    const streamId = await getActiveStreamId(session.user.id, conversationId);
    if (!streamId) return new Response(null, { status: 204 });

    // undefined = unknown streamId, null = stream already finished —
    // both mean "nothing live to attach to"; persistence has (or will
    // have) the completed message for the next history load.
    const stream = await streamContext.resumeExistingStream(streamId);
    if (!stream) return new Response(null, { status: 204 });

    return new Response(stream.pipeThrough(new TextEncoderStream()), {
      status: 200,
      headers: UI_MESSAGE_STREAM_HEADERS,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Authentication required"
    ) {
      return Response.json(
        {
          success: false,
          error: { code: "UNAUTHORIZED", message: "Authentication required" },
        },
        { status: 401 },
      );
    }
    // Redis/replay hiccups must not surface as chat errors — absence
    // semantics keep the client on today's behavior.
    logger.warn({
      layer: "ai",
      event: "resumable:get_failed",
      summary: "resume GET failed — returning 204 (no resume)",
      error,
    });
    return new Response(null, { status: 204 });
  }
}
