/**
 * ChatMessage Component — Sprint 38 Phase 4
 *
 * Renders a single chat message (user, assistant, or tool invocation).
 * Uses AI SDK v6 parts-based message model for rich content rendering.
 *
 * Assistant messages render full markdown via react-markdown + remark-gfm:
 * headings, code blocks (syntax-highlighted via lowlight), tables,
 * lists, blockquotes, links, strikethrough, and inline formatting.
 */

"use client";

import { ItemIcon } from "@/components/content/ItemIcon";
import { memo, useState, useCallback, useEffect, useMemo, useRef } from "react";
import { refreshWorkspacesNow } from "@/extensions/workplaces/state/workspace-sync";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { isLocalResource } from "@/lib/domain/ai/egress/addresses";
import { common, createLowlight } from "lowlight";
import { LEGACY_TOOL_IDS } from "@/lib/domain/ai/tools/repair";
import { AlertTriangle,
  Bot,
  BrainCircuit,
  Check,
  ChevronRight,
  CircleStop,
  Copy,
  FileOutput,
  FileText,
  FolderPlus,
  GitBranch,
  Globe,
  ScrollText,
  GripVertical,
  ImagePlus,
  Loader2,
  Pencil,
  RotateCcw,
  ShieldAlert,
  Table2,
  User,
  Volume2,
  Wrench,
  X,
  FolderSearch,
  EyeOff,
  Eye,
  ArrowDownToLine,
} from "lucide-react";
import { MediaInjectFlyout, type InjectMedia } from "./MediaInjectFlyout";
import { AnomalySurfaces, deriveMessageAnomalies } from "./AnomalyChips";
import { FlashcardDeckProposalCard } from "./FlashcardDeckProposalCard";
import {
  ColumnOptionsProposalCard,
  type ColumnOptionsProposalPayload,
} from "./ColumnOptionsProposalCard";
import {
  ColumnChangesProposalCard,
  type ColumnChangesProposalPayload,
} from "./ColumnChangesProposalCard";
import {
  DatabaseColumnsProposalCard,
  type DatabaseColumnsProposalPayload,
} from "./DatabaseColumnsProposalCard";
import {
  OutputDatabaseProposalCard,
  type OutputDatabaseProposalPayload,
} from "./OutputDatabaseProposalCard";
import {
  LinkedDatabasesProposalCard,
  type LinkedDatabasesProposalPayload,
} from "./LinkedDatabasesProposalCard";
import type {
  ExistingDatabase,
  LatestProposalIndex,
} from "./use-proposal-revision";
import {
  BatchGalleryCard,
  type BatchGalleryGroup,
  type BatchGalleryItem,
} from "./BatchGalleryCard";
import { FlashcardCardProposalList } from "./FlashcardCardProposalList";
import { cn } from "@/lib/core/utils";
import { calculateMenuPosition, type CalculatedPosition } from "@/lib/core/menu-positioning";
import { useContentStore } from "@/state/content-store";
import { parseScribeAction, type ScribeAction } from "@/lib/domain/ai/scribe/receipts";
import { parseColumnAnchor } from "@/lib/domain/data/column-anchor";
import { ArtifactContextMenu, openArtifactInSplitPane } from "./artifact-open";
import { useSettingsStore } from "@/state/settings-store";
import { useNotesPanelStore } from "@/state/notes-panel-store";
import { useImagePreviewStore } from "@/state/image-preview-store";
import { useTypewriter } from "@/lib/domain/ai/use-typewriter";
import type { UIMessage } from "ai";
import type { Components } from "react-markdown";
import type { ExtraProps } from "react-markdown";
import {
  getProviderTheme,
  type ProviderTheme,
} from "@/lib/design/system/ai-providers";
import { useResolvedTheme } from "@/lib/features/theme/useResolvedTheme";
import { PROVIDER_CATALOG } from "@/lib/domain/ai/providers/catalog";
// Direct path import — the ai-connections barrel would leak Prisma here.
import {
  computeTurnCost,
  formatUsdEstimate,
  readPersistedCost,
  type SessionUsage,
} from "@/lib/features/ai-connections/usage/pricing";
import { ReasoningRouter } from "./reasoning/ReasoningRouter";
import { parseCharterMessageAttachment } from "@/lib/domain/ai/charters/message-binding";
import {
  bulkReadFoldState,
  duplicatePartState,
  perceptionFoldState,
  shouldSupersedePart,
  type BulkReadFoldState,
  type DuplicatePartState,
  type PerceptionFoldState,
  userMarkState,
  isLockedReasoning,
  type UserMarkState,
} from "@/lib/domain/ai/context-diet";
import { partMarkKey } from "@/lib/domain/ai/context-marks";
import { exchangePartKeys } from "@/lib/domain/ai/use-context-marks";
import {
  readTurnSegment,
  type TurnStepSummary,
} from "@/lib/domain/ai/turn-diagnostics";
import { parseReadHeader } from "@/lib/domain/data/read-format";

/** "~32 tokens" under a thousand, "~6.1k tokens" above (chips, cards). */
function fmtTokens(n: number): string {
  return n >= 1000 ? `~${(n / 1000).toFixed(1)}k tokens` : `~${Math.round(n)} tokens`;
}

const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Title of a content node the user can open, for cards that only hold an
 * id (the approval card shows what the model passed — an id is honest but
 * unreadable). Empty until fetched; falls back to nothing on error.
 */
function useNodeTitle(id: string | undefined): string | null {
  // State keyed by the id it belongs to, so a changed id reads as "not
  // fetched" without a synchronous reset inside the effect.
  const [fetched, setFetched] = useState<{ id: string; title: string } | null>(null);
  const valid = !!id && UUID_LIKE.test(id);
  useEffect(() => {
    if (!valid || !id) return;
    let cancelled = false;
    fetch(`/api/content/content/${id}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const t = json?.data?.title ?? json?.data?.node?.title ?? json?.title;
        if (!cancelled && typeof t === "string") setFetched({ id, title: t });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, valid]);
  return valid && fetched && fetched.id === id ? fetched.title : null;
}
import { parseFolderContextMentionPart } from "@/lib/domain/ai-context/mention-part";
import {
  parseContentWriteReceipts,
  type ContentWriteReceipt,
} from "@/lib/domain/ai/content-write-receipts";
import {
  getOutputTargetLabel,
  type OutputTarget,
} from "@/lib/domain/ai/output-target";
import { inferReplyExportTitle } from "@/lib/domain/ai/reply-export";
import { screenImageOf } from "@/lib/domain/ai/tools/view-screen";
import { PREVIEW_SITE_THEME, themeShotsOf } from "@/lib/domain/ai/tools/theme-metadata";
import { toast } from "sonner";
import { MENTION_RE as MENTION_PATTERN } from "@/lib/domain/ai/mention-markup";

/**
 * Detect tool parts in AI SDK v6 UIMessage.
 *
 * Static tools have type "tool-{toolName}" with toolCallId, but NO toolName property.
 * Dynamic tools have type "dynamic-tool" with both toolCallId and toolName.
 * This helper detects both and extracts the tool name from wherever it lives.
 */
interface DetectedToolPart {
  toolCallId: string;
  toolName: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
  /** Present when state is approval-requested (needsApproval pause). */
  approvalId?: string;
}

function detectToolPart(part: unknown): DetectedToolPart | null {
  const p = part as Record<string, unknown>;
  if (!p || typeof p !== "object") return null;
  if (!("toolCallId" in p)) return null;

  const type = p.type as string | undefined;
  let toolName: string | undefined;

  // Static tools: type is "tool-{name}", no toolName property
  if (type && typeof type === "string" && type.startsWith("tool-")) {
    toolName = type.slice(5); // strip "tool-" prefix
  }

  // Dynamic tools: type is "dynamic-tool", has toolName property
  if ("toolName" in p && typeof p.toolName === "string") {
    toolName = p.toolName;
  }

  if (!toolName) return null;

  // Transcripts recorded before a tool was renamed still carry the old id in
  // their part type (`tool-getCurrentNote`). Normalize here — the one place
  // every tool part passes through — so every downstream check (chip labels,
  // note cards, result parsing) sees the current id and old chats keep
  // rendering as they always did.
  toolName = LEGACY_TOOL_IDS[toolName] ?? toolName;

  return {
    toolCallId: p.toolCallId as string,
    toolName,
    state: (p.state as string) || "unknown",
    input: p.input,
    output: p.output,
    errorText: typeof p.errorText === "string" ? p.errorText : undefined,
    approvalId: (p.approval as { id?: string } | undefined)?.id,
  };
}

/** Shape of the note payload returned by create_note / update_note tools. */
interface NotePayload {
  __notePayload: true;
  kind: "created" | "updated";
  /** What was created — defaults to "note"; propose_workflow sends "workflow" (S6). */
  noun?: string;
  contentId: string;
  title: string;
  parentId?: string | null;
  wordCount?: number;
  /**
   * How the write reached the document (AI collab write path). Absent on payloads
   * from tools that don't route through `writeNoteContent`.
   */
  route?: "collaboration" | "payload" | "payload-fallback";
}

/** Shape of the image payload returned by generate_image tool */
interface ImagePayload {
  __imagePayload: true;
  contentId: string;
  url: string;
  prompt: string;
  revisedPrompt?: string | null;
  providerId: string;
  modelId: string;
  width: number;
  height: number;
  fileName: string;
}

/** Shape of the audio payload returned by the generate_speech tool */
interface AudioPayload {
  __audioPayload: true;
  contentId: string;
  url: string;
  text: string;
  mimeType: string;
  durationSeconds?: number | null;
  providerId: string;
  modelId: string;
  fileName: string;
}

/**
 * Shape of the deck proposal payload returned by propose_deck.
 * Session 1: renders a read-only stub with a DISABLED commit button so
 * the affordance is visible before Session 2 wires up the POST.
 */
interface DeckProposalPayload {
  __deckProposal: true;
  name: string;
  parentDeckPath: string | null;
  parentDeckId: string | null;
  parentResolved: boolean;
  proposedPath: string;
  rationale: string;
  similarExistingPaths: string[];
}

/**
 * Shape of the card proposal payload returned by propose_cards.
 * Carries `requestedCount` and `batchLimit` so the rendered card can
 * display the truncation honestly (e.g. "10 of 15 requested").
 */
/**
 * Stage 3 — propose_deck_with_cards payload. Replaces the old
 * __deckWithCardsProposal sentinel. The deck info is embedded so the commit
 * step is self-sufficient: if `deck.deckExists` is false, the client
 * creates the deck (using deck.name + deck.parentDeckId) before
 * posting the cards. When the parent deck doesn't exist yet either
 * (deck.parentResolved === false), the card waits for a sibling
 * propose_deck card to fire `flashcard-deck-created` for the parent
 * path before "Add selected" enables.
 */
interface DeckWithCardsProposalPayload {
  __deckWithCardsProposal: true;
  deck: {
    name: string;
    proposedPath: string;
    parentDeckPath: string | null;
    parentDeckId: string | null;
    parentResolved: boolean;
    rationale: string | null;
    similarExistingPaths: string[];
    deckExists: boolean;
    deckId: string | null;
    existingName: string | null;
  };
  cards: Array<{
    front: string;
    back: string;
    frontLabel?: string;
    backLabel?: string;
  }>;
  requestedCount: number;
  batchLimit: number;
  sourceContentId: string | null;
}

// Shared lowlight instance — same config as TipTap editor
const lowlight = createLowlight(common);

interface ChatMessageProps {
  message: UIMessage;
  isStreaming?: boolean;
  /**
   * P4c lean context: this message's index in the conversation plus the
   * fold verdicts (perceptionFoldStates) — perception / read parts the
   * model no longer sees render collapsed, so the default view IS the
   * model's retained view (owner rule: no divergence between front and
   * back). Expanding is user-only and free.
   */
  messageIndex?: number;
  perceptionFolds?: Map<string, PerceptionFoldState> | null;
  /**
   * Repeated tool parts (duplicatePartStates): a call the model-facing
   * assembly dropped as a duplicate, or whose output it replaced with a
   * pointer to an identical earlier result, renders collapsed likewise.
   */
  duplicateFolds?: Map<string, DuplicatePartState> | null;
  /**
   * Last message index carrying a proposal of each kind (ChatPanel memo).
   * A card in an EARLIER message than the latest of its kind renders
   * superseded — Apply behind a confirm — so a re-proposal prompted by a
   * typed reply cannot leave two equally live Apply buttons.
   */
  latestProposalIndex?: LatestProposalIndex;
  /**
   * The user's existing databases (ChatPanel). Lets a creation card notice
   * that its tables are already there — the localStorage applied-flag is
   * per-origin and per-browser, so it says nothing on a second device.
   */
  existingDatabases?: ExistingDatabase[];
  /** Bulk database reads: fold/pin state per part (bulkReadFoldStates). */
  bulkReadFolds?: Map<string, BulkReadFoldState> | null;
  /**
   * User context marks (CONTEXT-WINDOW-EDITOR-PLAN §7): removed / behind
   * the line per part (userMarkStates) — the same map the chat route stubs
   * from. Marked parts render collapsed with a restore control.
   */
  userMarks?: Map<string, UserMarkState> | null;
  /** False on the live tail: no mark controls are offered there. */
  markable?: boolean;
  /** Executed vendor of this message's stamp — Anthropic locks signed thinking. */
  vendorId?: string;
  onTogglePartMark?: (messageId: string, key: string, removed: boolean) => void;
  onDropExchange?: (assistantMessageId: string, removed: boolean) => void;
  /** Put "the model reads from here" above this user message (null clears). */
  onSetLine?: (userMessageId: string | null) => void;
  /** True when the line sits above this user message. */
  lineAbove?: boolean;
  /**
   * Cumulative session usage (all assistant turns so far, aggregated by the
   * surface) — the avatar popover shows it beside the turn's own numbers so
   * a large turn total reads in context (P3 owner ask, 2026-09-02).
   */
  sessionUsage?: SessionUsage | null;
  /**
   * Whether ANY user message in this chat attached a charter — powers the
   * pre-approval warning on quest-declaring proposal cards (owner hit the
   * missing-charter foot-gun three runs straight; the card is the last
   * cheap moment to catch it). undefined = surface doesn't know: no
   * warning, no false positives.
   */
  charterAttached?: boolean;
  /**
   * True when this streaming message is a resumed stream (reload / second
   * tab), so the buffered flood settles in full instead of re-typing
   * already-generated content (AI 3.3). Inert unless `isStreaming`.
   */
  resumedStream?: boolean;
  /**
   * Provider id that produced this message. Drives per-message theming
   * (bubble shape, code-block chrome, typography). Falls back to the
   * surface's active provider when undefined — Session 4 will pass the
   * stamped provider once messages flow through the Conversation entity.
   */
  providerId?: string | null;
  /**
   * Model id that produced this message. Shown in the avatar hover
   * tooltip together with the provider name.
   */
  modelId?: string | null;
  /**
   * Edit a user message (Session 5a). When provided, user bubbles show a
   * hover pencil that swaps the bubble for an inline editor; confirming
   * supersedes this turn and re-runs from here.
   */
  onEdit?: (messageId: string, newText: string) => void;
  /**
   * Respond to a `needsApproval` tool pause (AI v3 core S1). When provided,
   * approval-requested tool parts render an approval card whose
   * Approve/Reject call this; the engine's sendAutomaticallyWhen resumes
   * the loop once all pending approvals are answered.
   */
  /**
   * AI v3.1 R1 — mid-run review. When true (full-page chat while the run
   * is streaming or parked on an approval), artifact cards default-click
   * into a SPLIT PANE so review never displaces the conversation.
   * Right-click "Open in split pane" is available regardless.
   */
  midRunPaneOpen?: boolean;
  onToolApprovalResponse?: (opts: {
    id: string;
    approved: boolean;
    reason?: string;
  }) => void;
  /**
   * False when this message is no longer the conversation's last — a
   * pending approval that far back can never execute (S4 smoke finding);
   * the card renders as expired instead of actionable.
   */
  approvalActionable?: boolean;
  /**
   * Regenerate an assistant message (Session 5a). When provided,
   * assistant messages show a hover refresh that re-runs the model.
   */
  onRegenerate?: (messageId: string) => void;
  /**
   * Branch/fork from this message. When provided, assistant messages show
   * a hover "Branch" action that forks the conversation up to here into a
   * new chat for exploring an alternate direction.
   */
  onBranch?: (messageId: string) => void;
  /** Disable edit/regenerate/branch (e.g. while a turn is streaming). */
  actionsDisabled?: boolean;
  /** Revert a specific edit by tool call ID — called when the user clicks "Undo" on an edit chip. */
  onRevertEdit?: (toolCallId: string) => void;
  /** Set of tool call IDs for which a pre-edit snapshot is available (drives undo button visibility). */
  revertableToolIds?: ReadonlySet<string>;
  /** Current chat destination used by the reply-to-note action. */
  outputTarget?: OutputTarget;
  /** Persistence context used to resolve the selected output target safely. */
  conversationId?: string | null;
  /** Rooted note/folder/chat for sidebar and full-page placement semantics. */
  contentId?: string | null;
}

/**
 * P4c collapsed rendering for a perception part the model has let go
 * (folded behind the latest batch checkpoint). Collapsed = one quiet line;
 * expanding shows the raw superseded output — user-only, costs no tokens,
 * and visually marks what the model no longer carries.
 */
/**
 * A `turn`-lifetime database read behind the latest user message (plan
 * §4.6). Reads as a CONTEXT EVENT, not a tool call (owner smoke
 * 2026-09-15: the first version looked like an unhelpful long tool line):
 * what left the model's context, how much it saves per turn, and that
 * expanding is free.
 */
function FoldedBulkReadPart({ part }: { part: unknown }) {
  const [expanded, setExpanded] = useState(false);
  const p = part as { output?: unknown };
  const raw = typeof p.output === "string" ? p.output : JSON.stringify(p.output, null, 2);
  const h = parseReadHeader(raw);
  const what = h
    ? `${h.rows} row${h.rows === 1 ? "" : "s"} of "${h.table}"`
    : "a database read";
  return (
    <div className="my-1.5">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="group flex w-full items-start gap-2 rounded-md border border-dashed border-black/10 bg-transparent px-2.5 py-1.5 text-left text-[11px] text-gray-500 transition-colors hover:bg-black/[0.03] dark:border-white/10 dark:text-gray-400 dark:hover:bg-white/[0.04]"
        title="This read left the model's context after the turn it served. It is not re-sent with later messages; the model reads the table again if a later step needs the rows. Expanding here is free."
      >
        <ChevronRight
          className={`mt-0.5 h-3 w-3 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`}
        />
        <span className="min-w-0">
          <span className="mr-1.5 rounded-sm bg-black/[0.06] px-1 py-px text-[9.5px] font-semibold uppercase tracking-wide text-gray-600 dark:bg-white/[0.08] dark:text-gray-300">
            Context folded
          </span>
          <span className="text-gray-600 dark:text-gray-300">{what}</span>
          {h && (
            <span>
              {" "}
              · {fmtTokens(h.tokens)} no longer re-sent each turn
            </span>
          )}
          <span className="block text-[10px] text-gray-400 dark:text-gray-500">
            Served the reply above; the model re-reads if a later step needs the rows. Expand to see what it read.
          </span>
        </span>
      </button>
      {expanded && (
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-black/5 bg-black/[0.02] p-2 text-[11px] text-gray-600 dark:border-white/5 dark:bg-white/[0.03] dark:text-gray-300">
          {raw}
        </pre>
      )}
    </div>
  );
}

/** Chip copy per fold verdict — says WHY the model no longer carries it. */
const FOLD_CHIP_COPY: Record<
  Exclude<PerceptionFoldState, "kept"> | DuplicatePartState | Exclude<UserMarkState, "kept">,
  { label: string; title: string }
> = {
  removed: {
    label: "removed from context by you",
    title:
      "You removed this from what the model carries; the transcript keeps it. Restore any time",
  },
  "behind-line": {
    label: "behind the line — the model reads from below it",
    title:
      "Above “the model reads from here”; stubbed for the model, visible to you. Clear the line to restore",
  },
  "folded-distilled": {
    label: "folded at checkpoint — digested into the run records",
    title:
      "Folded at batch checkpoint — the model no longer carries this; expanding is free",
  },
  "folded-turn": {
    label: "folded — digested into the reply that followed",
    title:
      "Folded after the turn — the model no longer carries this; expanding is free",
  },
  "dropped-duplicate-call": {
    label: "duplicate of an earlier call — not resent",
    title:
      "This call already appears earlier in the transcript; the model sees it once",
  },
  "identical-output": {
    label: "identical to an earlier result — nothing changed",
    title:
      "Same input and output as an earlier call; the model gets a pointer to that one",
  },
};

function FoldedPerceptionPart({
  part,
  reason = "folded-distilled",
  onRestore,
}: {
  part: unknown;
  reason?: keyof typeof FOLD_CHIP_COPY;
  /** User marks only: put the part back into context. */
  onRestore?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const p = part as { type?: string; output?: unknown };
  const toolName = (p.type ?? "tool-").replace(/^tool-/, "");
  const copy = FOLD_CHIP_COPY[reason];
  const raw = (() => {
    const out = p.output as { value?: unknown } | unknown;
    const v =
      out && typeof out === "object" && "value" in (out as object)
        ? (out as { value: unknown }).value
        : out;
    return typeof v === "string" ? v : JSON.stringify(v, null, 2);
  })();
  return (
    <div className="my-1">
      <button
        type="button"
        onClick={() => setExpanded((e) => !e)}
        className="inline-flex items-center gap-1.5 rounded-md border border-black/5 bg-black/[0.02] px-2 py-1 text-[11px] text-gray-500 transition-colors hover:bg-black/[0.05] dark:border-white/5 dark:bg-white/[0.03] dark:text-gray-400 dark:hover:bg-white/[0.06]"
        title={copy.title}
      >
        <ChevronRight
          className={`h-3 w-3 shrink-0 transition-transform ${expanded ? "rotate-90" : ""}`}
        />
        <span>
          {toolName} · {copy.label}
        </span>
      </button>
      {onRestore && (
        <button
          type="button"
          onClick={onRestore}
          className="ml-1.5 inline-flex items-center gap-1 rounded-md border border-amber-500/30 px-1.5 py-0.5 text-[10px] text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
          title="Put this back into what the model carries"
        >
          <Eye className="h-3 w-3" /> restore
        </button>
      )}
      {expanded && (
        <pre className="mt-1 max-h-64 overflow-auto rounded-md border border-black/5 bg-black/[0.02] p-2 text-[10px] leading-snug text-gray-600 dark:border-white/5 dark:bg-white/[0.03] dark:text-gray-300">
          {raw}
        </pre>
      )}
    </div>
  );
}

/** A text / reasoning / file part the user removed: struck, greyed, restorable. */
function RemovedTextPart({
  text,
  reason,
  onRestore,
}: {
  text: string;
  reason: Exclude<UserMarkState, "kept">;
  onRestore?: () => void;
}) {
  const copy = FOLD_CHIP_COPY[reason];
  return (
    <div className="my-1 flex items-start gap-2 rounded-md border border-amber-500/15 bg-amber-500/[0.04] px-2 py-1 text-[12px] text-gray-500 dark:text-gray-400" title={copy.title}>
      <EyeOff className="mt-0.5 h-3 w-3 shrink-0 text-amber-600/70 dark:text-amber-300/70" />
      <span className="min-w-0 flex-1 line-through decoration-amber-500/60 line-clamp-3">{text}</span>
      {onRestore && (
        <button
          type="button"
          onClick={onRestore}
          className="shrink-0 rounded-md border border-amber-500/30 px-1.5 py-0.5 text-[10px] text-amber-700 hover:bg-amber-500/10 dark:text-amber-300"
          title="Put this back into what the model carries"
        >
          restore
        </button>
      )}
    </div>
  );
}

export const ChatMessage = memo(function ChatMessage({
  message,
  isStreaming = false,
  messageIndex,
  latestProposalIndex,
  existingDatabases,
  perceptionFolds = null,
  duplicateFolds = null,
  bulkReadFolds = null,
  userMarks = null,
  markable = false,
  vendorId,
  onTogglePartMark,
  onDropExchange,
  onSetLine,
  lineAbove = false,
  sessionUsage = null,
  charterAttached,
  resumedStream = false,
  providerId,
  modelId,
  onEdit,
  onRegenerate,
  onBranch,
  actionsDisabled = false,
  onRevertEdit,
  revertableToolIds,
  onToolApprovalResponse,
  approvalActionable = true,
  midRunPaneOpen = false,
  outputTarget,
  conversationId,
  contentId,
}: ChatMessageProps) {
  const isUser = message.role === "user";
  const isAssistant = message.role === "assistant";
  const theme = getProviderTheme(providerId);

  // Typewriter reveal — on by default, user-toggleable in settings.
  const typingEffect = useSettingsStore((s) => s.ai?.typingEffect);
  const typingActive = (typingEffect ?? true) && isStreaming;

  // Reasoning surface — render `reasoning` parts when the model emits
  // them. Toggleable via settings; default on. (Session 6)
  const showReasoning = useSettingsStore((s) => s.ai?.showReasoning);
  const reasoningEnabled = showReasoning ?? true;

  // Plain text of this message (joined text parts) — the edit seed.
  const messageText = useMemo(
    () =>
      message.parts
        .filter((p): p is { type: "text"; text: string } => p.type === "text")
        .map((p) => p.text)
        .join("")
        .trim(),
    [message.parts],
  );

  // Failure surface for this turn (output limit / tool errors / captcha) —
  // derived from the durable transcript so live and reloaded views agree.
  const messageAnomalies = useMemo(
    () =>
      isAssistant
        ? deriveMessageAnomalies(
            message.parts as unknown[],
            (message as { metadata?: Record<string, unknown> }).metadata,
            Boolean(messageText),
            isStreaming,
          )
        : [],
    [isAssistant, message, messageText, isStreaming],
  );

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportTitle, setExportTitle] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  /**
   * Snapshot of the message's `@[Title](id)` mentions captured at edit
   * start. On commit we walk this list and re-canonicalize each plain
   * `@Title` token back to its full form so the edit doesn't strip the
   * content-id from existing mentions. Order matches first-occurrence
   * semantics — useful when the same label appears twice.
   */
  const mentionMapRef = useRef<Array<{ label: string; id: string }>>([]);

  const beginEdit = useCallback(() => {
    // Convert `@[Title](id)` → `@Title` for the textarea display. The
    // user sees readable text; we restore the canonical form on save.
    const map: Array<{ label: string; id: string }> = [];
    const cleaned = messageText.replace(
      new RegExp(MENTION_PATTERN.source, "g"),
      (_, label, id) => {
        map.push({ label, id });
        return `@${label}`;
      },
    );
    mentionMapRef.current = map;
    setDraft(cleaned);
    setEditing(true);
  }, [messageText]);

  const handleCopyMessage = useCallback(async () => {
    if (!messageText) return;
    try {
      await navigator.clipboard.writeText(messageText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard may be blocked in iframe contexts — silent */
    }
  }, [messageText]);

  const beginReplyExport = useCallback(() => {
    setExportTitle(inferReplyExportTitle(messageText));
    setExportError(null);
    setExportOpen(true);
  }, [messageText]);

  const handleReplyExport = useCallback(async () => {
    const title = exportTitle.trim();
    if (!title || !outputTarget || exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const response = await fetch("/api/ai/reply-to-note", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          markdown: messageText,
          messageId: message.id,
          conversationId,
          contentId,
          outputTarget,
        }),
      });
      const body = (await response.json()) as {
        success?: boolean;
        error?: string;
        data?: {
          contentId?: string;
          receipt?: ContentWriteReceipt | null;
        };
      };
      if (!response.ok || !body.success || !body.data?.contentId) {
        throw new Error(body.error || "Couldn't create the note.");
      }

      window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
      window.dispatchEvent(
        new CustomEvent("dg:notes-refresh", {
          detail: { contentId: body.data.contentId },
        }),
      );
      setExportOpen(false);
      toast.success(
        body.data.receipt
          ? `Created "${title}" in ${body.data.receipt.location.title}`
          : `Created "${title}"`,
      );
    } catch (error) {
      setExportError(
        error instanceof Error ? error.message : "Couldn't create the note.",
      );
    } finally {
      setExporting(false);
    }
  }, [
    contentId,
    conversationId,
    exportTitle,
    exporting,
    message.id,
    messageText,
    outputTarget,
  ]);

  const commitEdit = useCallback(() => {
    let next = draft.trim();
    // Restore `@[Title](id)` for each preserved mention. Each mapping
    // consumes its first matching `@Title` substring; if the user
    // deleted that mention during edit we skip it (the canonical token
    // stays gone, which is the correct outcome).
    for (const m of mentionMapRef.current) {
      const token = `@${m.label}`;
      const idx = next.indexOf(token);
      if (idx === -1) continue;
      next =
        next.slice(0, idx) +
        `@[${m.label}](${m.id})` +
        next.slice(idx + token.length);
    }
    setEditing(false);
    if (!next || next === messageText) return;
    onEdit?.(message.id, next);
  }, [draft, messageText, onEdit, message.id]);

  // Pre-scan: extract image + note + flashcard-proposal payloads from ALL
  // tool parts at message level. More reliable than detecting inside the
  // parts loop because it handles streaming state transitions and part
  // type variations.
  const {
    imagePayloads,
    audioPayloads,
    notePayloads,
    writeReceipts,
    scribeActions,
    deckProposals,
    deckWithCardsProposals,
    columnOptionsProposals,
    columnChangesProposals,
    databaseColumnsProposals,
    outputDatabaseProposals,
    linkedDatabasesProposals,
    unknownProposals,
    hasRunningTools,
  } = useMemo(() => {
    const images: ImagePayload[] = [];
    const audios: AudioPayload[] = [];
    const notes: NotePayload[] = [];
    const writes: Array<{
      toolCallId: string;
      receipt: ContentWriteReceipt;
    }> = [];
    // Scribe (SCRIBE-PLAN §5): landings, reorganizes, delegations — each
    // with its Undo / Open affordance.
    const scribeActs: Array<{ toolCallId: string; action: ScribeAction }> = [];
    const deckProps: DeckProposalPayload[] = [];
    const deckWithCardsProps: DeckWithCardsProposalPayload[] = [];
    const columnOptionsProps: ColumnOptionsProposalPayload[] = [];
    const columnChangesProps: ColumnChangesProposalPayload[] = [];
    const dbColumnsProps: DatabaseColumnsProposalPayload[] = [];
    const outputDbProps: OutputDatabaseProposalPayload[] = [];
    const linkedDbProps: LinkedDatabasesProposalPayload[] = [];
    const unknownProps: string[] = [];
    let running = false;
    const seenImageIds = new Set<string>();
    const seenAudioIds = new Set<string>();
    const seenNoteIds = new Set<string>();

    for (const part of message.parts) {
      const tp = detectToolPart(part);
      if (!tp) continue;

      if (tp.state === "input-streaming" || tp.state === "input-available") {
        running = true;
      }

      if (tp.state === "output-available" && tp.output !== undefined) {
        const receipts = parseContentWriteReceipts(tp.output);
        for (const receipt of receipts) {
          writes.push({ toolCallId: tp.toolCallId, receipt });
        }
        const scribeAction = parseScribeAction(tp.output);
        if (scribeAction) {
          scribeActs.push({ toolCallId: tp.toolCallId, action: scribeAction });
        }
        const image = parseImagePayload(tp.output);
        if (image && !seenImageIds.has(image.contentId)) {
          seenImageIds.add(image.contentId);
          images.push(image);
          continue;
        }
        const audio = parseAudioPayload(tp.output);
        if (audio && !seenAudioIds.has(audio.contentId)) {
          seenAudioIds.add(audio.contentId);
          audios.push(audio);
          continue;
        }
        // New results use the generic write receipt. Keep the legacy note
        // parser only for already-persisted conversations from before the
        // receipt contract landed.
        const note =
          receipts.length === 0 ? parseNotePayload(tp.output) : null;
        if (note && !seenNoteIds.has(note.contentId)) {
          seenNoteIds.add(note.contentId);
          notes.push(note);
          continue;
        }
        const deck = parseDeckProposal(tp.output);
        if (deck) {
          deckProps.push(deck);
          continue;
        }
        const cards = parseDeckWithCardsProposal(tp.output);
        if (cards) {
          deckWithCardsProps.push(cards);
          continue;
        }
        const columnOptions = parseColumnOptionsProposal(tp.output);
        if (columnOptions) {
          columnOptionsProps.push(columnOptions);
          continue;
        }
        const columnChanges = parseColumnChangesProposal(tp.output);
        if (columnChanges) {
          columnChangesProps.push(columnChanges);
          continue;
        }
        const dbColumns = parseDatabaseColumnsProposal(tp.output);
        if (dbColumns) {
          dbColumnsProps.push(dbColumns);
          continue;
        }
        const outputDb = parseOutputDatabaseProposal(tp.output);
        if (outputDb) {
          outputDbProps.push(outputDb);
          continue;
        }
        const linkedDbs = parseLinkedDatabasesProposal(tp.output);
        if (linkedDbs) {
          linkedDbProps.push(linkedDbs);
          continue;
        }
        // No card claimed it. If it is still a proposal, say so rather than
        // letting the turn's point disappear into a raw tool bubble.
        const unknown = detectUnknownProposal(tp.output);
        if (unknown && !unknownProps.includes(unknown)) {
          unknownProps.push(unknown);
        }
      }
    }

    return {
      imagePayloads: images,
      audioPayloads: audios,
      notePayloads: notes,
      writeReceipts: writes,
      scribeActions: scribeActs,
      deckProposals: deckProps,
      deckWithCardsProposals: deckWithCardsProps,
      columnOptionsProposals: columnOptionsProps,
      columnChangesProposals: columnChangesProps,
      databaseColumnsProposals: dbColumnsProps,
      outputDatabaseProposals: outputDbProps,
      linkedDatabasesProposals: linkedDbProps,
      unknownProposals: unknownProps,
      hasRunningTools: running,
    };
  }, [message.parts]);

  // Sibling-aware chip text: receipts in one message that share a title
  // prefix show their distinguishing tail (siblingReceiptLabels).
  const writeReceiptLabels = useMemo(
    () => siblingReceiptLabels(writeReceipts.map((w) => w.receipt.title)),
    [writeReceipts],
  );

  // §5 batch gallery (owner shape 2026-09-03): group each RECORDED batch
  // into ONE card — an item gallery with per-item raw expansion. Anchors
  // are durable, not the live fold boundary (owner smoke 2026-09-03: the
  // boundary sits AT the checkpoint and vanishes when the run closes, so
  // boundary-gated cards either never formed or un-collapsed at run end —
  // condensation must be permanent). A batch docks at its checkpoint; the
  // FINAL batch (which skips its checkpoint by design) docks at
  // record_iteration_findings, anchored on its last recorded item. The
  // in-flight batch stays live and loose until its anchor lands.
  const batchGroups = useMemo(() => {
    const parts = (message.parts ?? []) as Array<Record<string, unknown>>;
    const roles = new Map<
      number,
      { kind: "member" } | { kind: "card"; group: BatchGalleryGroup }
    >();
    let pending: number[] = [];
    let items: BatchGalleryItem[] = [];
    let memberIdxs: number[] = [];
    let lastRecordIdx: number | null = null;
    for (let idx = 0; idx < parts.length; idx++) {
      const p = parts[idx] ?? {};
      const type = typeof p.type === "string" ? p.type : "";
      const state = (p as { state?: string }).state;
      if (type === "tool-record_item_result" && state === "output-available") {
        const input = (p.input ?? {}) as Record<string, unknown>;
        const output = (p.output ?? {}) as Record<string, unknown>;
        items.push({
          label:
            typeof input.itemLabel === "string" && input.itemLabel
              ? input.itemLabel
              : String(input.itemKey ?? "item"),
          ...(typeof input.url === "string" && input.url
            ? { url: input.url }
            : {}),
          ...(typeof input.status === "string"
            ? { status: input.status }
            : {}),
          ...(typeof input.fitPercent === "number"
            ? { fitPercent: input.fitPercent }
            : {}),
          ...(typeof input.qualified === "boolean"
            ? { qualified: input.qualified }
            : {}),
          ...(typeof input.verdict === "string" && input.verdict
            ? { verdict: input.verdict }
            : {}),
          ...(output.rowStatus === "created" || output.rowStatus === "updated"
            ? { rowStatus: output.rowStatus as "created" | "updated" }
            : {}),
          ...(Array.isArray(output.captureErrors) &&
          output.captureErrors.length > 0
            ? { captureFailed: true }
            : {}),
          rawParts: [...pending.map((j) => parts[j]), p],
        });
        memberIdxs.push(...pending, idx);
        lastRecordIdx = idx;
        pending = [];
        continue;
      }
      if (
        type === "tool-record_batch_checkpoint" &&
        state === "output-available"
      ) {
        if (items.length > 0) {
          const input = (p.input ?? {}) as Record<string, unknown>;
          for (const m of memberIdxs) roles.set(m, { kind: "member" });
          for (const j of pending) roles.set(j, { kind: "member" });
          roles.set(idx, {
            kind: "card",
            group: {
              batchNumber:
                typeof input.batchNumber === "number"
                  ? input.batchNumber
                  : null,
              itemsRecordedSoFar:
                typeof input.itemsRecordedSoFar === "number"
                  ? input.itemsRecordedSoFar
                  : null,
              batchSummary:
                typeof input.batchSummary === "string"
                  ? input.batchSummary
                  : null,
              items,
            },
          });
        }
        pending = [];
        items = [];
        memberIdxs = [];
        lastRecordIdx = null;
        continue;
      }
      // Run close: the FINAL batch skips its checkpoint by design, so the
      // findings result is its dock anchor — the card lands on the last
      // recorded item's index; the findings bubble itself stays visible.
      if (
        type === "tool-record_iteration_findings" &&
        state === "output-available"
      ) {
        if (items.length > 0 && lastRecordIdx != null) {
          const input = (p.input ?? {}) as Record<string, unknown>;
          for (const m of memberIdxs) roles.set(m, { kind: "member" });
          roles.set(lastRecordIdx, {
            kind: "card",
            group: {
              batchNumber: null,
              itemsRecordedSoFar: null,
              batchSummary:
                typeof input.resultSummary === "string"
                  ? input.resultSummary
                  : null,
              items,
            },
          });
        }
        pending = [];
        items = [];
        memberIdxs = [];
        lastRecordIdx = null;
        continue;
      }
      // Only batch traffic is groupable: narration, reasoning, step marks
      // and perception outputs between records belong to the NEXT item.
      // Anything else (the proposal card, unrelated tool calls) renders
      // normally and never disappears into a card.
      if (
        type === "text" ||
        type === "reasoning" ||
        type === "step-start" ||
        shouldSupersedePart(p)
      ) {
        pending.push(idx);
      }
    }
    return roles.size > 0 ? roles : null;
  }, [message.parts]);

  // Whether to show a persistent "still working" cue at the END of a streaming
  // assistant turn. True while streaming, no tool is running, AND the tail of the
  // message isn't ACTIVELY producing visible output (growing text / non-empty
  // reasoning). That captures every "model is thinking, nothing moving" gap —
  // the pre-first-token phase (parts hold only an invisible `step-start`) AND the
  // long reasoning AFTER a tool result (tool cards are visible, but nothing new
  // is streaming). Reasoning models sit in these gaps for MINUTES, so a
  // persistent animated cue is what separates "thinking" from "frozen". Running
  // tools have their own ThinkingIndicator above, so they're excluded here.
  const showWorking = useMemo(() => {
    if (!isStreaming || !isAssistant || hasRunningTools) return false;
    const last = message.parts[message.parts.length - 1] as
      | { type?: string; text?: string }
      | undefined;
    const lastType = last?.type;
    const lastActivelyStreaming =
      (lastType === "text" && (last?.text ?? "").length > 0) ||
      (lastType === "reasoning" && (last?.text ?? "").trim().length > 0);
    return !lastActivelyStreaming;
  }, [isStreaming, isAssistant, hasRunningTools, message.parts]);

  // Coalesce text runs into single render units (v3 ship fix, 2026-07-18):
  // provider-native web-search answers stream as MANY text parts — the
  // provider emits a new part per cited span, so bubble-per-part produced
  // a wall of fragment windows (a lone "." or a bare "- " each in its own
  // bubble). One logical passage = ONE bubble. Join with "" — the split
  // points are artificial; the model's own whitespace/newlines live inside
  // the part texts, so plain concatenation reconstructs the original
  // markdown. Invisible parts (citation sources, step boundaries) must not
  // break a run either; only genuinely rendered parts (tools, files,
  // reasoning) do.
  type MessagePart = (typeof message.parts)[number];
  const renderParts = useMemo(() => {
    const units: Array<{ key: number; part: MessagePart }> = [];
    let run: { key: number; text: string } | null = null;
    const flush = () => {
      if (run !== null) {
        units.push({
          key: run.key,
          part: { type: "text", text: run.text } as MessagePart,
        });
        run = null;
      }
    };
    for (let i = 0; i < message.parts.length; i++) {
      const part = message.parts[i];
      if (part.type === "text") {
        const text = (part as { text?: string }).text ?? "";
        if (run !== null) run.text += text;
        else run = { key: i, text };
        continue;
      }
      if (
        part.type === "source-url" ||
        part.type === "source-document" ||
        part.type === "step-start"
      ) {
        continue;
      }
      flush();
      units.push({ key: i, part });
    }
    flush();
    return units;
  }, [message.parts]);

  // Native-provider web search (Anthropic/OpenAI/Google big-provider tools)
  // surfaces its sources as `source-url`/`source-document` parts rather than a
  // `search_web` tool card — those parts are skipped by the unit renderer
  // above, so the search was previously invisible. Count them so the message
  // can show "Searched the web · N sources", matching the integrated-search
  // tool-card count.
  const webSourceCount = useMemo(() => {
    let n = 0;
    for (const part of message.parts) {
      if (part.type === "source-url" || part.type === "source-document") n += 1;
    }
    return n;
  }, [message.parts]);

  // NOTE: tree-refresh + content-updated dispatch for AI note writes
  // lives in `use-conversation-engine.ts` `onFinish` — fires exactly
  // once per AI completion. Putting that logic here (in the render
  // path) re-fired every time a historical assistant message mounted,
  // which caused a refetch loop on page open. Do NOT move it back.

  return (
    <>
    <div
      // Assistant turns get aria-live="polite" so screen-reader users
      // hear streaming progress without interrupting other speech.
      // User turns are static (no SR announcement needed). aria-busy
      // on streaming so SR doesn't try to re-announce on every chunk.
      role={isAssistant ? "article" : undefined}
      aria-live={isAssistant && isStreaming ? "polite" : undefined}
      aria-busy={isAssistant && isStreaming ? true : undefined}
      aria-label={
        isAssistant
          ? `Assistant message${isStreaming ? ", in progress" : ""}`
          : "Your message"
      }
      className={cn(
        "group flex gap-3 px-4 py-3",
        isUser && "flex-row-reverse"
      )}
      onCopy={(e) => {
        const text = serializeSelectionForCopy(e.currentTarget);
        if (text == null) return;
        e.clipboardData.setData("text/plain", text);
        e.preventDefault();
      }}
    >
      {/* Avatar */}
      {isUser ? (
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-blue-500/15 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400">
          <User className="h-4 w-4" />
        </div>
      ) : (
        <AssistantAvatar
          providerId={providerId}
          modelId={modelId}
          metadata={
            (message as { metadata?: Record<string, unknown> }).metadata
          }
          sessionUsage={sessionUsage}
        />
      )}

      {/* Message content. User bubbles are positioned right via flex-row-reverse
          (line ~267) and the action row uses its own justify-end, so we do NOT
          add text-right here — keeping text-left makes line-wrapped bullet
          lists / multi-line prompts read left-to-right while the bubble still
          sits on the right side of the column. */}
      <div
        className={cn(
          "min-w-0 space-y-2",
          theme.bubble.columnClassName,
        )}
      >
        {/* Inline editor for user messages (Session 5a) */}
        {editing && isUser ? (
          <div className="space-y-1.5">
            <textarea
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  commitEdit();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(false);
                }
              }}
              rows={Math.min(8, Math.max(1, draft.split("\n").length))}
              // Visually mirror the view-mode bubble. Three pieces:
              //   - matching bg / border / padding / radius (so the
              //     bubble appears to become editable in place);
              //   - `field-sizing: content` lets the textarea shrink
              //     to its text width like the view's `inline-block`
              //     bubble (Chromium 123+, Firefox 124+); fallback is
              //     `w-full` which is still legible just wider;
              //   - `max-w-full` keeps it from overflowing the column.
              style={{ fieldSizing: "content" } as React.CSSProperties}
              className="w-full max-w-full resize-y rounded-xl border border-blue-500/20 bg-blue-600/10 text-blue-950 dark:bg-blue-600/30 dark:text-blue-100 px-3.5 py-2.5 text-sm leading-relaxed outline-none focus:border-blue-400/60 focus:ring-2 focus:ring-blue-400/30 align-top"
            />
            <div className="flex items-center justify-end gap-1.5">
              <button
                onClick={() => setEditing(false)}
                className="rounded-md px-2 py-1 text-[11px] text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={commitEdit}
                className="rounded-md px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 transition-colors"
                title="Save & re-run (⌘/Ctrl+Enter)"
              >
                Save &amp; submit
              </button>
            </div>
          </div>
        ) : (
        <>
        {/* Render message parts (text runs pre-coalesced — see renderParts) */}
        {renderParts.map(({ key: i, part }) => {
          // §5 batch gallery: parts grouped into a batch render as ONE
          // card at the checkpoint's index; member parts render nothing.
          const groupRole = batchGroups?.get(i);
          if (groupRole?.kind === "member") return null;
          if (groupRole?.kind === "card") {
            return <BatchGalleryCard key={i} group={groupRole.group} />;
          }
          // Parts the model no longer sees render collapsed — the default
          // view equals the retained context. Same maps as the server fold
          // (perceptionFoldStates / duplicatePartStates), one implementation.
          // Duplicates first: a dropped duplicate call is gone from the
          // model's view entirely, whatever its fold state.
          // User marks first (CONTEXT-WINDOW-EDITOR-PLAN §7): the route
          // applies them before every rule fold, and the chip precedence
          // mirrors that. Locked Anthropic thinking ignores a mark.
          const rawMark =
            userMarks && typeof messageIndex === "number"
              ? userMarkState(userMarks, messageIndex, i)
              : null;
          const markState =
            rawMark === "removed" || rawMark === "behind-line" ? rawMark : null;
          if (markState && !isLockedReasoning(message, part, vendorId)) {
            const restore =
              markState === "removed" && onTogglePartMark
                ? () => onTogglePartMark(message.id, partMarkKey(part, i), false)
                : undefined;
            if (part.type === "text") {
              return (
                <RemovedTextPart
                  key={i}
                  text={(part as { text?: string }).text ?? ""}
                  reason={markState}
                  onRestore={restore}
                />
              );
            }
            if (part.type === "reasoning" || part.type === "file") {
              return (
                <RemovedTextPart
                  key={i}
                  text={part.type === "file" ? ((part as { filename?: string }).filename ?? "attachment") : "Thinking"}
                  reason={markState}
                  onRestore={restore}
                />
              );
            }
            return (
              <FoldedPerceptionPart key={i} part={part} reason={markState} onRestore={restore} />
            );
          }
          const dupState =
            duplicateFolds && typeof messageIndex === "number"
              ? duplicatePartState(duplicateFolds, messageIndex, i)
              : null;
          if (dupState) {
            return <FoldedPerceptionPart key={i} part={part} reason={dupState} />;
          }
          const foldState =
            perceptionFolds && typeof messageIndex === "number"
              ? perceptionFoldState(perceptionFolds, messageIndex, i)
              : null;
          if (foldState === "folded-distilled" || foldState === "folded-turn") {
            return <FoldedPerceptionPart key={i} part={part} reason={foldState} />;
          }
          // Bulk database reads (plan §4.6): a `turn` read behind the
          // latest user message renders folded; pinned reads carry their
          // state into the tool bubble's summary.
          const bulkState =
            bulkReadFolds && typeof messageIndex === "number"
              ? bulkReadFoldState(bulkReadFolds, messageIndex, i)
              : null;
          if (bulkState === "folded") {
            return <FoldedBulkReadPart key={i} part={part} />;
          }
          // Reasoning / "thinking" parts (Session 6). Routed to a
          // provider-themed renderer keyed on this message's stamped
          // providerId — not the panel's active provider — so branched
          // chats with mixed providers stay coherent.
          if (part.type === "reasoning" && reasoningEnabled) {
            const reasoningText =
              (part as { type: "reasoning"; text?: string }).text ?? "";
            if (!reasoningText) return null;
            return (
              <ReasoningRouter
                key={i}
                providerId={providerId}
                text={reasoningText}
                streaming={isStreaming && isAssistant}
              />
            );
          }

          // Playbook attachments are durable data parts bound to the user
          // turn, rather than composer-only state. They render as a sent
          // attachment and are ignored by the SDK's model conversion; the
          // server adds independently validated model context.
          if (part.type === "data-charter" || part.type === "data-playbook") {
            const playbook = parseCharterMessageAttachment(part);
            if (!playbook) return null;
            const phaseLabel =
              playbook.phaseCount > 0
                ? ` · Phase ${Math.min(playbook.phaseIndex + 1, playbook.phaseCount)}/${playbook.phaseCount}`
                : "";
            return (
              <div
                key={i}
                title="Charter attached to this message"
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/[0.08] px-2.5 py-1.5 text-xs text-indigo-700 dark:text-indigo-300"
              >
                <ScrollText className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{playbook.title}</span>
                {phaseLabel && (
                  <span className="shrink-0 text-indigo-500/80 dark:text-indigo-300/70">
                    {phaseLabel}
                  </span>
                )}
              </div>
            );
          }

          // Folder-mention durable trace (FOLDER-CONTEXT-CAPSULE-PLAN
          // Phase 4 / D13): the gate outcome snapshot that rode the sent
          // message — survives after the composer chip clears, so context
          // spend stays auditable per turn.
          if (part.type === "data-folder-context") {
            const gate = parseFolderContextMentionPart(part);
            if (!gate) return null;
            const detail =
              gate.status === "fresh"
                ? gate.refreshedNodes > 0
                  ? `context refreshed · ${gate.refreshedNodes} nodes${gate.generationCalls > 0 ? ` · ${gate.generationCalls} calls` : ""}`
                  : "context fresh"
                : gate.status === "stale"
                  ? `stale context served${gate.reason ? ` (${gate.reason})` : ""}`
                  : gate.status === "none"
                    ? "no context available"
                    : gate.status === "optedOut"
                      ? "AI context disabled"
                      : "context was still updating at send";
            return (
              <div
                key={i}
                title={`Folder mention: ${gate.title} — ${detail}`}
                className={`inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                  gate.status === "fresh"
                    ? "border-emerald-500/30 bg-emerald-500/[0.06] text-emerald-700 dark:text-emerald-300"
                    : gate.status === "stale"
                      ? "border-amber-500/30 bg-amber-500/[0.06] text-amber-700 dark:text-amber-300"
                      : "border-black/15 bg-black/[0.03] text-gray-600 dark:border-white/15 dark:bg-white/[0.04] dark:text-gray-300"
                }`}
              >
                <FolderSearch className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{gate.title}</span>
                <span className="shrink-0 opacity-75">· {detail}</span>
              </div>
            );
          }

          // Attached files (Session 5b) — image thumbnail or file pill.
          // Clicking opens the backing referenced ContentNode in the
          // content viewer (the id rides in providerMetadata.app).
          if (part.type === "file") {
            const filePart = part as {
              type: "file";
              url?: string;
              mediaType?: string;
              filename?: string;
              providerMetadata?: { app?: { contentNodeId?: string } };
            };
            const nodeId = filePart.providerMetadata?.app?.contentNodeId;
            const openContent = nodeId
              ? () =>
                  useContentStore.getState().setSelectedContentId(nodeId)
              : undefined;
            const isImg = filePart.mediaType?.startsWith("image/");
            if (isImg && filePart.url) {
              const imgUrl = filePart.url;
              return (
                // eslint-disable-next-line @next/next/no-img-element -- user-attached image, arbitrary host
                <img
                  key={i}
                  src={imgUrl}
                  alt={filePart.filename ?? "attachment"}
                  onClick={() =>
                    useImagePreviewStore.getState().open([
                      {
                        src: imgUrl,
                        alt: filePart.filename ?? "image",
                        downloadUrl: imgUrl,
                      },
                    ])
                  }
                  title="Preview image"
                  className="max-h-64 max-w-full cursor-zoom-in rounded-lg border border-black/10 dark:border-white/10 inline-block hover:opacity-90 transition-opacity"
                />
              );
            }
            // Audio attachment → inline player so the user can replay the clip.
            if (filePart.mediaType?.startsWith("audio/") && filePart.url) {
              return (
                <audio
                  key={i}
                  controls
                  src={filePart.url}
                  preload="metadata"
                  className="my-1 max-w-full rounded-lg"
                />
              );
            }
            return (
              <button
                key={i}
                type="button"
                onClick={openContent}
                disabled={!openContent}
                title={openContent ? "Open attachment" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/5 px-2.5 py-1.5 text-xs text-gray-600 dark:text-gray-300",
                  openContent && "hover:bg-black/[0.06] dark:hover:bg-white/10 transition-colors cursor-pointer",
                )}
              >
                <ItemIcon contentType="file" fileName={filePart.filename} mimeType={filePart.mediaType} size="h-3.5 w-3.5 shrink-0" />
                <span className="truncate max-w-[200px]">
                  {filePart.filename ?? "Attachment"}
                </span>
              </button>
            );
          }

          if (part.type === "text") {
            if (!part.text) {
              if (isStreaming && isAssistant) {
                return (
                  <StreamingIndicator key={i} indicator={theme.streamingIndicator} />
                );
              }
              return null;
            }

            // User messages: simple bubble, no markdown — but DO render
            // mention pills so @[Title](id) tokens (rewritten in handleSend)
            // don't show as raw markdown syntax.
            if (isUser) {
              return (
                <div
                  key={i}
                  className="inline-block rounded-xl px-3.5 py-2.5 text-sm leading-relaxed bg-blue-600/10 text-blue-950 dark:bg-blue-600/30 dark:text-blue-100 border border-blue-500/20"
                >
                  <UserMessageText text={part.text} />
                </div>
              );
            }

            // Assistant messages: full markdown rendering, theme-driven,
            // with the subtle typewriter reveal while streaming.
            return (
              <div
                key={i}
                className={cn(
                  "text-sm",
                  theme.bubble.assistantClassName,
                  theme.bubble.paddingClassName,
                  theme.bubble.proseClassName,
                )}
                style={{ fontFamily: theme.typography.fontFamily }}
              >
                <AssistantText
                  text={part.text}
                  theme={theme}
                  active={typingActive}
                  settleInitial={resumedStream}
                />
              </div>
            );
          }

          // Tool parts: detect via detectToolPart helper (handles both static and dynamic)
          // Image generation tool results render as GeneratedImageCard at message level below.
          // Note creation/update tool results render as NotePayloadCard at message level below.
          // Flashcard proposals render as DeckProposalCard / CardProposalList at message level below.
          const toolPart = detectToolPart(part);
          if (toolPart) {
            // needsApproval pause: the loop is parked until the user
            // responds. Render the approval card instead of the bubble.
            if (
              toolPart.state === "approval-requested" &&
              toolPart.approvalId &&
              toolPart.toolName === "phase_checkpoint"
            ) {
              return (
                <PhaseCheckpointCard
                  key={i}
                  input={toolPart.input}
                  approvalId={toolPart.approvalId}
                  onRespond={
                    approvalActionable ? onToolApprovalResponse : undefined
                  }
                  expired={!approvalActionable}
                />
              );
            }
            if (
              toolPart.state === "approval-requested" &&
              toolPart.approvalId
            ) {
              // Standing context (plan §4.6a rule 3): database reads made
              // in this same message BEFORE the proposal are pinned for the
              // run — the card says so, with sizes, before the user approves.
              const standingReads =
                toolPart.toolName === "propose_item_iteration"
                  ? message.parts
                      .slice(0, i)
                      .map((prior) => {
                        const q = prior as { type?: string; state?: string; output?: unknown };
                        if (q.type !== "tool-query_database" || q.state !== "output-available") return null;
                        return parseReadHeader(typeof q.output === "string" ? q.output : "");
                      })
                      .filter((h): h is NonNullable<typeof h> => !!h)
                  : [];
              return (
                <ToolApprovalCard
                  key={i}
                  toolName={toolPart.toolName}
                  args={toolPart.input}
                  standingReads={standingReads}
                  charterAttached={charterAttached}
                  approvalId={toolPart.approvalId}
                  onRespond={
                    approvalActionable ? onToolApprovalResponse : undefined
                  }
                  expired={!approvalActionable}
                />
              );
            }
            if (toolPart.state === "output-available") {
              if (parseImagePayload(toolPart.output) !== null) return null;
              if (parseAudioPayload(toolPart.output) !== null) return null;
              if (parseNotePayload(toolPart.output) !== null) return null;
              if (parseDeckProposal(toolPart.output) !== null) return null;
              if (parseDeckWithCardsProposal(toolPart.output) !== null) return null;
              if (parseColumnOptionsProposal(toolPart.output) !== null) return null;
              if (parseColumnChangesProposal(toolPart.output) !== null) return null;
              if (parseDatabaseColumnsProposal(toolPart.output) !== null) return null;
              if (parseOutputDatabaseProposal(toolPart.output) !== null) return null;
              if (parseLinkedDatabasesProposal(toolPart.output) !== null) return null;
              // A proposal with no card in this build renders as a notice
              // below, not as raw JSON in a tool bubble.
              if (detectUnknownProposal(toolPart.output) !== null) return null;
            }

            return (
              <ToolCallBubble
                key={i}
                toolName={toolPart.toolName}
                toolCallId={toolPart.toolCallId}
                // A "running" part on a message that is no longer streaming
                // is a contradiction — the turn ended, so the tool can never
                // return (owner report, 2026-09-04: interrupts that bypass
                // the engine's stop() left eternal spinners in the persisted
                // transcript). Render it settled as an honest interruption;
                // live streams are untouched.
                state={
                  !isStreaming &&
                  (toolPart.state === "input-streaming" ||
                    toolPart.state === "input-available")
                    ? "output-error"
                    : toolPart.state
                }
                args={toolPart.input}
                result={toolPart.output}
                pinState={bulkState}
                onRemoveFromContext={
                  markable && onTogglePartMark && toolPart.state === "output-available"
                    ? () => onTogglePartMark(message.id, partMarkKey(part, i), true)
                    : undefined
                }
                errorText={
                  !isStreaming &&
                  (toolPart.state === "input-streaming" ||
                    toolPart.state === "input-available")
                    ? "Stopped by the user — the turn was interrupted before this tool returned."
                    : toolPart.errorText
                }
                isRevertable={revertableToolIds?.has(toolPart.toolCallId) ?? false}
                onRevertEdit={onRevertEdit}
              />
            );
          }

          return null;
        })}

        {/* Native-provider web search summary (AI 3.4 smoke finding): big
            providers cite via source parts, not a search_web card, so show
            how many sources the search consulted. */}
        {webSourceCount > 0 && (
          <div className="mt-1 inline-flex items-center gap-1.5 rounded-md bg-black/[0.03] px-2 py-1 text-[11px] text-gray-500 dark:bg-white/5 dark:text-gray-400">
            <Globe className="h-3 w-3 shrink-0 opacity-70" />
            <span>
              Searched the web · {webSourceCount} source
              {webSourceCount === 1 ? "" : "s"}
            </span>
          </div>
        )}

        {/* Image cards — rendered at message level for reliability */}
        {imagePayloads.map((payload) => (
          <GeneratedImageCard key={payload.contentId} payload={payload} />
        ))}

        {/* Audio cards — inline player for generate_speech results */}
        {audioPayloads.map((payload) => (
          <GeneratedAudioCard key={payload.contentId} payload={payload} />
        ))}

        {/* Note cards — clickable link affordance for create_note / update_note */}
        {notePayloads.map((payload) => (
          <NotePayloadCard
            key={payload.contentId}
            payload={payload}
            midRunPaneOpen={midRunPaneOpen}
          />
        ))}

        {/* Scribe actions (SCRIBE-PLAN §5): a landing with Undo, a
            reorganize with Undo, a delegation with Open. */}
        {scribeActions.length > 0 && (
          <div className="my-1 flex flex-wrap gap-1.5">
            {scribeActions.map(({ toolCallId, action }) => (
              <ScribeActionChip key={`${toolCallId}-${action.kind}`} action={action} />
            ))}
          </div>
        )}

        {/* Durable write receipts — every AI tool that persists content
            declares both the written node and its effective tree location.
            Flow + wrap as compact chips (smoke finding) rather than a
            full-width vertical stack. */}
        {writeReceipts.length > 0 && (
          <div className="my-1 flex flex-wrap gap-1.5">
            {writeReceipts.map(({ toolCallId, receipt }, index) => (
              <ContentWriteReceiptCard
                key={`${toolCallId}-${receipt.contentId}-${index}`}
                receipt={receipt}
                label={writeReceiptLabels[index]}
                midRunPaneOpen={midRunPaneOpen}
              />
            ))}
          </div>
        )}

        {/* Deck proposals — Session 2: interactive card with POST commit */}
        {deckProposals.map((payload, i) => (
          <FlashcardDeckProposalCard key={`deck-${i}`} payload={payload} />
        ))}

        {/* Card proposals — Session 2: inline editing + per-row checkboxes + bulk POST.
            `proposalId` threads through to localStorage so the "already-added"
            row state persists across chat reloads — without it, reloading would
            re-enable "Add selected" and let the user duplicate the batch. */}
        {deckWithCardsProposals.map((payload, i) => (
          <FlashcardCardProposalList
            key={`cards-${i}`}
            payload={payload}
            proposalId={`${message.id}-cards-${i}`}
          />
        ))}

        {/* Column-options proposals — Apply merges into the column's live
            config. The already-applied flag is keyed by proposal CONTENT
            inside the card: message ids change when a streamed conversation
            persists, so they cannot key anything durable. */}
        {/* A card demotes when a STRICTLY later message carries a proposal
            of the same kind — same-turn siblings both stay live. */}
        {columnOptionsProposals.map((payload, i) => (
          <ColumnOptionsProposalCard
            key={`column-options-${i}`}
            payload={payload}
            superseded={
              messageIndex !== undefined &&
              latestProposalIndex?.columnOptions !== undefined &&
              messageIndex < latestProposalIndex.columnOptions
            }
          />
        ))}

        {/* Column-change proposals — the reshape counterpart to the
            add-only card. Apply sends ONE request per checked change
            (rename → PATCH, remove → DELETE), so a mid-way failure reports
            what actually landed. Removals arrive unchecked. */}
        {columnChangesProposals.map((payload, i) => (
          <ColumnChangesProposalCard
            key={`column-changes-${i}`}
            payload={payload}
            superseded={
              messageIndex !== undefined &&
              latestProposalIndex?.columnChanges !== undefined &&
              messageIndex < latestProposalIndex.columnChanges
            }
          />
        ))}

        {/* Database-column proposals (D3) — Apply POSTs one column at a
            time to an EXISTING table, so a mid-way failure reports a partial
            result rather than an all-or-nothing lie. */}
        {databaseColumnsProposals.map((payload, i) => (
          <DatabaseColumnsProposalCard
            key={`db-columns-${i}`}
            payload={payload}
            superseded={
              messageIndex !== undefined &&
              latestProposalIndex?.databaseColumns !== undefined &&
              messageIndex < latestProposalIndex.databaseColumns
            }
          />
        ))}

        {/* Output-database proposals (P5) — Apply creates the table via
            POST /api/content/data; applied flag is content-keyed. */}
        {outputDatabaseProposals.map((payload, i) => (
          <OutputDatabaseProposalCard
            key={`output-db-${i}`}
            payload={payload}
            existingDatabases={existingDatabases}
            superseded={
              messageIndex !== undefined &&
              latestProposalIndex?.outputDatabase !== undefined &&
              messageIndex < latestProposalIndex.outputDatabase
            }
          />
        ))}

        {/* Linked-database proposals (P2) — Apply creates every table and
            relation in ONE transaction via POST /api/content/data/batch. */}
        {linkedDatabasesProposals.map((payload, i) => (
          <LinkedDatabasesProposalCard
            key={`linked-dbs-${i}`}
            payload={payload}
            existingDatabases={existingDatabases}
            superseded={
              messageIndex !== undefined &&
              latestProposalIndex?.linkedDatabases !== undefined &&
              messageIndex < latestProposalIndex.linkedDatabases
            }
          />
        ))}

        {/* A proposal this build has no card for — the browser is behind the
            server. Explicit beats a silently missing card. */}
        {unknownProposals.map((sentinel) => (
          <div
            key={sentinel}
            className="flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-500/[0.06] px-3 py-2 text-[12px] text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/[0.08] dark:text-amber-200"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              This turn produced a{" "}
              <span className="font-medium">
                {readableProposalName(sentinel)}
              </span>{" "}
              proposal that this page cannot display — the app was updated
              since this tab was opened. Reload to see and apply it. Nothing
              was created.
            </span>
          </div>
        ))}

        {/* Thinking indicator — shows during tool execution */}
        {isStreaming && isAssistant && hasRunningTools && (
          <ThinkingIndicator />
        )}

        {/* Persistent "working" cue for every thinking gap in the turn — the
            pre-first-token phase AND the long reasoning after a tool result
            (where cards are visible but nothing is streaming). Shows elapsed
            time so a multi-minute reasoning model reads as alive, not frozen. */}
        {showWorking && <WorkingIndicator />}

        {/* Anomaly surfaces — the single failure pipeline for this turn:
            interruptions render as quiet inline lines (model-switch-divider
            grammar), turn failures (output limit, tool errors, ok:false
            results, captcha) as pill chips. Derived from durable parts +
            metadata, so live and reloaded transcripts always agree. */}
        {isAssistant && messageAnomalies.length > 0 && (
          <AnomalySurfaces anomalies={messageAnomalies} />
        )}

        {/* Hover actions — icon-only, with tooltip + aria-label for a11y.
            Copy on every message; edit (user); regenerate + branch
            (assistant). Hidden until row hover; suppressed while streaming. */}
        {!isStreaming && messageText && (
          <div
            // `focus-within` keeps the action bar visible when a button
            // inside it has keyboard focus — without this, keyboard users
            // tab into invisible (opacity-0) buttons that they can't
            // see they've focused.
            className={cn(
              "flex items-center gap-0.5 group-hover:opacity-100 focus-within:opacity-100 transition-opacity text-gray-500",
              isAssistant ? "opacity-60" : "opacity-0",
              isUser ? "justify-end" : "justify-start",
            )}
          >
            <MessageActionButton
              onClick={() => void handleCopyMessage()}
              label={copied ? "Copied" : "Copy"}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </MessageActionButton>

            {isAssistant && outputTarget && (
              <MessageActionButton
                onClick={beginReplyExport}
                disabled={actionsDisabled}
                label={`Send reply to output target: ${getOutputTargetLabel(outputTarget)}`}
              >
                <FileOutput className="h-3.5 w-3.5" />
              </MessageActionButton>
            )}

            {isUser && onEdit && (
              <MessageActionButton
                onClick={() => onEdit(message.id, messageText)}
                disabled={actionsDisabled}
                label="Re-run this message"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </MessageActionButton>
            )}
            {isUser && onEdit && (
              <MessageActionButton
                onClick={beginEdit}
                disabled={actionsDisabled}
                label="Edit & re-run"
              >
                <Pencil className="h-3.5 w-3.5" />
              </MessageActionButton>
            )}
            {isAssistant && onRegenerate && (
              <MessageActionButton
                onClick={() => onRegenerate(message.id)}
                disabled={actionsDisabled}
                label="Regenerate response"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </MessageActionButton>
            )}
            {isAssistant && markable && onDropExchange && (() => {
              const keys = exchangePartKeys(message);
              const dropped =
                keys.length > 0 &&
                typeof messageIndex === "number" &&
                message.parts.every((p, idx) => {
                  const k = partMarkKey(p, idx);
                  return !keys.includes(k) || userMarkState(userMarks ?? new Map(), messageIndex, idx) != null;
                });
              return (
                <MessageActionButton
                  onClick={() => onDropExchange(message.id, !dropped)}
                  disabled={actionsDisabled || keys.length === 0}
                  label={dropped ? "Put this exchange back into context" : "Drop this exchange from context (the transcript keeps it)"}
                >
                  {dropped ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                </MessageActionButton>
              );
            })()}
            {isUser && onSetLine && (markable || lineAbove) && typeof messageIndex === "number" && messageIndex > 0 && (
              <MessageActionButton
                onClick={() => onSetLine(lineAbove ? null : message.id)}
                disabled={actionsDisabled}
                label={lineAbove ? "Clear the line — the model reads everything again" : "The model reads from here — stop carrying everything above"}
              >
                <ArrowDownToLine className={cn("h-3.5 w-3.5", lineAbove && "text-amber-500")} />
              </MessageActionButton>
            )}
            {isAssistant && onBranch && (
              <MessageActionButton
                onClick={() => onBranch(message.id)}
                disabled={actionsDisabled}
                label="Branch a new chat from here"
              >
                <GitBranch className="h-3.5 w-3.5" />
              </MessageActionButton>
            )}
          </div>
        )}
        </>
        )}
      </div>
    </div>
    {exportOpen &&
      outputTarget &&
      createPortal(
        <ReplyExportDialog
          title={exportTitle}
          targetLabel={getOutputTargetLabel(outputTarget)}
          busy={exporting}
          error={exportError}
          onTitleChange={setExportTitle}
          onCancel={() => {
            if (!exporting) setExportOpen(false);
          }}
          onSubmit={() => void handleReplyExport()}
        />,
        document.body,
      )}
    </>
  );
});

function ReplyExportDialog({
  title,
  targetLabel,
  busy,
  error,
  onTitleChange,
  onCancel,
  onSubmit,
}: {
  title: string;
  targetLabel: string;
  busy: boolean;
  error: string | null;
  onTitleChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [busy, onCancel]);

  return (
    <div
      className="fixed inset-0 z-[160] flex items-center justify-center bg-black/45 px-4 backdrop-blur-[2px]"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="reply-export-title"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
        className="w-full max-w-md rounded-xl border border-black/10 bg-white p-4 shadow-2xl dark:border-white/10 dark:bg-[#1b1b1d]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="reply-export-title"
              className="text-sm font-semibold text-gray-900 dark:text-gray-100"
            >
              Send reply to output target
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Destination: {targetLabel}.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close"
            className="rounded-md p-1 text-gray-500 hover:bg-black/5 hover:text-gray-800 disabled:opacity-40 dark:hover:bg-white/10 dark:hover:text-gray-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label
          htmlFor="reply-export-name"
          className="mt-4 block text-xs font-medium text-gray-700 dark:text-gray-300"
        >
          Note name
        </label>
        <input
          id="reply-export-name"
          autoFocus
          value={title}
          maxLength={255}
          onChange={(event) => onTitleChange(event.target.value)}
          placeholder="Name this note"
          disabled={busy}
          className="mt-1.5 w-full rounded-lg border border-black/15 bg-black/[0.025] px-3 py-2 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:border-blue-500/60 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60 dark:border-white/15 dark:bg-white/[0.04] dark:text-gray-100"
        />
        {error && (
          <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg px-3 py-1.5 text-xs text-gray-600 hover:bg-black/5 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-white/10"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !title.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:cursor-default disabled:opacity-40"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Create note
          </button>
        </div>
      </form>
    </div>
  );
}

/**
 * Icon-only message action with an accessible tooltip. `label` drives
 * both the native hover tooltip (`title`) and the screen-reader name
 * (`aria-label`), so the row stays compact without losing affordance.
 */
function MessageActionButton({
  onClick,
  label,
  disabled = false,
  children,
}: {
  onClick: () => void;
  label: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="inline-flex items-center justify-center rounded-md p-1 hover:text-gray-800 dark:hover:text-gray-200 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors disabled:opacity-40 disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60"
    >
      {children}
    </button>
  );
}

// ─── Markdown Renderer ───────────────────────────────────────


/**
 * `[[Title]]` / `[[Title|Display]]` as the model writes it — copied from the
 * run ledger's wiki-link convention, where nothing in chat rendered it
 * (owner, 2026-09-22: the closing summary showed literal brackets). Resolved
 * by TITLE on click, since the model has no id when it writes this form.
 */
const WIKI_LINK_PATTERN = /\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g;

/** Pre-process @[Title](id) mentions into markdown-safe placeholders */
function preprocessMentions(text: string): string {
  return text
    .replace(MENTION_PATTERN, (_, title, id) => `[@@${title}](mention:${id})`)
    .replace(
      WIKI_LINK_PATTERN,
      (_, title: string, display?: string) =>
        `[@@${(display ?? title).trim()}](wiki:${encodeURIComponent(title.trim())})`,
    );
}

/**
 * A `[[Title]]` pill: looks like a mention, resolves on click by searching
 * the user's content for that exact title (case-insensitive), preferring a
 * database when several match — the model writes these for ledgers.
 */
function WikiPill({ title }: { title: string }) {
  const [busy, setBusy] = useState(false);
  const open = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(
        `/api/content/search?query=${encodeURIComponent(title)}&caseSensitive=false`,
        { credentials: "include" },
      );
      const body = (await res.json()) as {
        data?: { items?: Array<{ id: string; title: string; contentType?: string }> };
      };
      const items = body.data?.items ?? [];
      const wanted = title.trim().toLowerCase();
      const exact = items.filter((i) => i.title.trim().toLowerCase() === wanted);
      const pick =
        exact.find((i) => i.contentType === "data") ?? exact[0] ?? items[0] ?? null;
      if (pick) useContentStore.getState().setSelectedContentId(pick.id);
      else toast.error(`No content titled "${title}"`);
    } catch {
      toast.error(`Could not look up "${title}"`);
    } finally {
      setBusy(false);
    }
  }, [busy, title]);
  return (
    <button
      type="button"
      onClick={() => void open()}
      data-mention="true"
      data-label={title}
      data-wiki="true"
      title={`Open "${title}"`}
      className="inline-flex items-center gap-0.5 rounded bg-blue-500/15 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 px-1.5 py-0.5 text-xs font-medium hover:bg-blue-500/25 dark:hover:bg-blue-500/30 transition-colors cursor-pointer disabled:opacity-60"
      disabled={busy}
    >
      {title}
    </button>
  );
}

/**
 * Copy from a message bubble keeps mentions as `@[Title](id)` — the same
 * canonical form the composer pastes back into a pill (owner, 2026-09-22).
 * A `[[wiki]]` pill has no id and copies as `[[Title]]`.
 */
function serializeSelectionForCopy(root: HTMLElement): string | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const holder = document.createElement("div");
  holder.appendChild(range.cloneContents());
  let out = "";
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.nodeValue ?? "";
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.dataset.mention) {
      const label = el.dataset.label ?? el.textContent ?? "";
      out += el.dataset.wiki ? `[[${label}]]` : `@[${label}](${el.dataset.id ?? ""})`;
      return;
    }
    if (el.tagName === "BR") {
      out += "\n";
      return;
    }
    const block = /^(P|DIV|LI|H[1-6]|PRE|TR)$/.test(el.tagName);
    for (const child of Array.from(el.childNodes)) walk(child);
    if (block && !out.endsWith("\n")) out += "\n";
  };
  for (const child of Array.from(holder.childNodes)) walk(child);
  return out.replace(/\n+$/, "");
}

/**
 * Render a user message bubble: plain text outside of mention syntax,
 * MentionPill for each `@[Title](id)` match. Intentionally does NOT
 * process markdown — user-typed `**bold**` should stay literal.
 */
function UserMessageText({ text }: { text: string }) {
  const segments = useMemo(() => {
    const out: Array<
      | { kind: "text"; value: string }
      | { kind: "mention"; title: string; id: string }
    > = [];
    let cursor = 0;
    // Clone the regex so iteration state doesn't leak between renders.
    const re = new RegExp(MENTION_PATTERN.source, "g");
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      if (match.index > cursor) {
        out.push({ kind: "text", value: text.slice(cursor, match.index) });
      }
      out.push({ kind: "mention", title: match[1], id: match[2] });
      cursor = match.index + match[0].length;
    }
    if (cursor < text.length) {
      out.push({ kind: "text", value: text.slice(cursor) });
    }
    return out;
  }, [text]);

  return (
    <span className="whitespace-pre-wrap">
      {segments.map((seg, i) =>
        seg.kind === "text" ? (
          <span key={i}>{seg.value}</span>
        ) : (
          <MentionPill key={i} title={seg.title} contentId={seg.id} />
        ),
      )}
    </span>
  );
}

/**
 * Assistant text with optional typewriter reveal. When `active` (the
 * message is streaming and the setting is on), the text is revealed
 * progressively; otherwise it renders in full immediately. Lives in its
 * own component so the typewriter hook can run per text-part without
 * violating the rules of hooks.
 */
function AssistantText({
  text,
  theme,
  active,
  settleInitial = false,
}: {
  text: string;
  theme: ProviderTheme;
  active: boolean;
  settleInitial?: boolean;
}) {
  const revealed = useTypewriter(text, active, settleInitial);
  return <MarkdownContent text={revealed} theme={theme} />;
}

/** Full markdown renderer for assistant messages */
function MarkdownContent({ text, theme }: { text: string; theme: ProviderTheme }) {
  const processed = useMemo(() => preprocessMentions(text), [text]);
  const components = useMemo(() => buildMarkdownComponents(theme), [theme]);

  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {processed}
    </ReactMarkdown>
  );
}

/**
 * Build the react-markdown component map. Most elements are theme-
 * neutral; only `code` (fenced) consumes the provider theme so its
 * header chrome / wrapper styling matches the active provider.
 */
function buildMarkdownComponents(theme: ProviderTheme): Components {
  return {
  ...themeNeutralMarkdownComponents,
  code: (props: React.JSX.IntrinsicElements["code"] & ExtraProps) => {
    const { children, className, node, ...rest } = props;
    void node;
    const match = /language-(\w+)/.exec(className || "");

    // Fenced code block (wrapped in <pre> by react-markdown)
    if (match) {
      return (
        <CodeBlock language={match[1]} theme={theme}>
          {String(children).replace(/\n$/, "")}
        </CodeBlock>
      );
    }

    // Inline code
    return (
      <code
        {...rest}
        className="rounded bg-black/[0.06] text-amber-700 dark:bg-white/10 dark:text-amber-300 px-1 py-0.5 text-xs font-mono"
      >
        {children}
      </code>
    );
  },
  };
}

/**
 * Theme-neutral subset of the markdown component map — extracted so
 * `buildMarkdownComponents` can spread it alongside the theme-dependent
 * `code` handler.
 */
/**
 * An image named in model-written markdown. Drawing a remote one requests its
 * address, which can carry note text out, so it is offered as a link instead
 * (see lib/domain/ai/egress/addresses.ts).
 */
function ReplyImage({ src, alt }: { src: string; alt: string }) {
  if (!src) return null;
  const appOrigin = typeof window === "undefined" ? undefined : window.location.origin;
  if (isLocalResource(src, appOrigin)) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} className="max-w-full rounded-lg my-2" />;
  }
  return (
    <a
      href={src}
      target="_blank"
      rel="noopener noreferrer"
      title={src}
      className="my-1 inline-block break-all text-[12px] text-gray-600 underline underline-offset-2 dark:text-gray-300"
    >
      Image from {hostOf(src)}{alt ? `: ${alt}` : ""} (not loaded)
    </a>
  );
}

function hostOf(src: string): string {
  try {
    // The base only matters for "//host" addresses, which would not parse alone.
    return new URL(src, "https://app.invalid").host || "another site";
  } catch {
    return "another site";
  }
}

const themeNeutralMarkdownComponents: Components = {
  // ── Headings ──
  h1: ({ children }) => (
    <h1 className="text-xl font-bold mt-4 mb-2 text-gray-900 dark:text-white/90 first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="text-lg font-bold mt-3.5 mb-2 text-gray-900 dark:text-white/90 first:mt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="text-base font-semibold mt-3 mb-1.5 text-gray-900/90 dark:text-white/85 first:mt-0">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="text-sm font-semibold mt-2.5 mb-1 text-gray-900/85 dark:text-white/80 first:mt-0">
      {children}
    </h4>
  ),
  h5: ({ children }) => (
    <h5 className="text-sm font-medium mt-2 mb-1 text-gray-800/85 dark:text-white/75 first:mt-0">
      {children}
    </h5>
  ),
  h6: ({ children }) => (
    <h6 className="text-xs font-medium mt-2 mb-1 text-gray-700 dark:text-white/70 uppercase tracking-wide first:mt-0">
      {children}
    </h6>
  ),

  // ── Images — suppress AI-generated images already shown as GeneratedImageCards ──
  img: ({ src, alt }) => {
    const srcStr = typeof src === "string" ? src : "";
    if (srcStr && (srcStr.includes("r2.cloudflarestorage.com") || srcStr.includes("/ai-gen-"))) {
      return null;
    }
    return <ReplyImage src={srcStr} alt={alt || ""} />;
  },

  // ── Paragraphs ──
  p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,

  // ── Links — detect mention pills ──
  a: ({ href, children }) => {
    if (href?.startsWith("mention:")) {
      const contentId = href.slice(8);
      const title = String(children ?? "").replace(/^@@/, "");
      return <MentionPill title={title} contentId={contentId} />;
    }
    if (href?.startsWith("wiki:")) {
      const title = decodeURIComponent(href.slice(5));
      return <WikiPill title={title} />;
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300 underline underline-offset-2 transition-colors"
      >
        {children}
      </a>
    );
  },

  // ── Lists ──
  ul: ({ children }) => (
    <ul className="mb-2 ml-4 list-disc space-y-0.5 marker:text-gray-500 dark:text-gray-400 last:mb-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-2 ml-4 list-decimal space-y-0.5 marker:text-gray-500 dark:text-gray-400 last:mb-0">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1">{children}</li>,

  // ── Blockquotes ──
  blockquote: ({ children }) => (
    <blockquote className="border-l-2 border-primary/40 pl-3 my-2 text-gray-600 dark:text-gray-400 italic">
      {children}
    </blockquote>
  ),

  // ── Inline formatting ──
  strong: ({ children }) => (
    <strong className="font-semibold text-[#8A6A00] dark:text-[#FFD700]">{children}</strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => (
    <del className="text-gray-500 dark:text-gray-400 line-through">{children}</del>
  ),
  pre: ({ children }) => <>{children}</>,

  // ── Tables ──
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
      <table className="w-full text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="bg-black/[0.03] dark:bg-white/5 border-b border-black/10 dark:border-white/10">{children}</thead>
  ),
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => (
    <tr className="border-b border-black/5 dark:border-white/5 last:border-0">{children}</tr>
  ),
  th: ({ children }) => (
    <th className="px-3 py-1.5 text-left font-medium text-gray-700 dark:text-gray-300">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-3 py-1.5 text-gray-600 dark:text-gray-400">{children}</td>
  ),

  // ── Horizontal Rule ──
  hr: () => <hr className="my-3 border-black/10 dark:border-white/10" />,

  // ── Task list checkbox (from remark-gfm) ──
  input: (props: React.JSX.IntrinsicElements["input"]) => {
    if (props.type === "checkbox") {
      return (
        <input
          type="checkbox"
          checked={props.checked}
          readOnly
          className="mr-1.5 accent-primary"
        />
      );
    }
    return <input {...props} />;
  },
};

// ─── Code Block with Syntax Highlighting + Copy ───────────────

function CodeBlock({
  language,
  children,
  theme,
}: {
  language: string;
  children: string;
  theme: ProviderTheme;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(children).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }, [children]);

  // Syntax highlight via lowlight
  const highlighted = useMemo(() => {
    try {
      if (lowlight.registered(language)) {
        const tree = lowlight.highlight(language, children);
        return renderHast(tree);
      }
    } catch {
      // Fall through to plain text
    }
    return null;
  }, [language, children]);

  return (
    <div className={cn("group/code relative my-2", theme.codeBlock.wrapperClassName)}>
      {/* Header bar */}
      <div className={theme.codeBlock.headerClassName}>
        {theme.codeBlock.showLanguagePill ? (
          <span className="uppercase tracking-wider text-gray-500 dark:text-gray-400 font-medium">
            {language}
          </span>
        ) : (
          <span />
        )}
        {theme.codeBlock.showCopyButton && (
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 transition-colors"
            title="Copy code"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-green-600 dark:text-green-400" />
                <span className="text-green-600 dark:text-green-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span>Copy</span>
              </>
            )}
          </button>
        )}
      </div>
      {/* Code content */}
      <pre className="overflow-x-auto p-3 text-xs font-mono leading-relaxed text-gray-700 dark:text-gray-300">
        <code>{highlighted ?? children}</code>
      </pre>
    </div>
  );
}

/**
 * Render lowlight HAST tree to React elements.
 * Lowlight returns a hast (HTML AST) tree; we convert it to React nodes.
 */
interface HastNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function renderHast(tree: { children: HastNode[] }): React.ReactNode[] {
  return tree.children.map((node, i) => renderHastNode(node, i));
}

function renderHastNode(node: HastNode, key: number): React.ReactNode {
  if (node.type === "text") {
    return node.value;
  }
  if (node.type === "element" && node.tagName === "span") {
    const className = Array.isArray(node.properties?.className)
      ? (node.properties.className as string[]).join(" ")
      : (node.properties?.className as string) ?? "";
    return (
      <span key={key} className={className}>
        {node.children?.map((child, ci) => renderHastNode(child, ci))}
      </span>
    );
  }
  // Fallback: render children
  if (node.children) {
    return node.children.map((child, ci) => renderHastNode(child, ci));
  }
  return null;
}

// ─── Existing Sub-Components ─────────────────────────────────

/**
 * Assistant avatar with provider/model/usage tooltip.
 *
 * Tooltip:
 *   - shows after a 1-second deliberate hover (cursor-pass-through guard)
 *   - rendered in a body-level portal anchored to the avatar's
 *     getBoundingClientRect, so message-bubble overflow:hidden / rounded
 *     corners can't clip or reflow it
 *   - displays provider name + model name + this turn's input/output
 *     tokens when present in message.metadata.usage
 *
 * Background tints to the producing provider's brand color so the
 * avatar itself is an at-a-glance provider indicator.
 */
type UsageShape = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
} | undefined;

function extractUsage(metadata: Record<string, unknown> | undefined): UsageShape {
  if (!metadata || typeof metadata !== "object") return undefined;
  const usage = (metadata as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") return undefined;
  const u = usage as Record<string, unknown>;
  const num = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;
  return {
    inputTokens: num(u.inputTokens),
    outputTokens: num(u.outputTokens),
    totalTokens: num(u.totalTokens),
  };
}

/** The turn's generation wall time (ms), persisted on finish (see the route). */
function extractDurationMs(
  metadata: Record<string, unknown> | undefined,
): number | undefined {
  const d = (metadata as { durationMs?: unknown } | undefined)?.durationMs;
  return typeof d === "number" && Number.isFinite(d) && d >= 0 ? d : undefined;
}

/**
 * Estimated turn cost for display (COST-METERING-PLAN.md).
 *
 * Precedence:
 *   1. Persisted `metadata.cost` — priced at write time, version-pinned.
 *   2. Persisted unpriced marker — render "cost n/a", never $0.
 *   3. Live/legacy fallback — price the visible usage at CURRENT rates
 *      (streaming turns carry raw per-request metadata that hasn't been
 *      through the accumulator yet; pre-feature history rows never will).
 */
type CostDisplay =
  | { kind: "priced"; usd: number; current: boolean }
  | { kind: "unpriced" }
  | undefined;

function extractCostDisplay(
  metadata: Record<string, unknown> | undefined,
  providerId: string | null | undefined,
  modelId: string | null | undefined,
): CostDisplay {
  const raw = (metadata as { cost?: unknown } | undefined)?.cost;
  const persisted = readPersistedCost(raw);
  if (persisted) return { kind: "priced", usd: persisted.usd, current: false };
  if (
    raw &&
    typeof raw === "object" &&
    (raw as { unpriced?: unknown }).unpriced === true
  ) {
    return { kind: "unpriced" };
  }
  const usage = (metadata as { usage?: unknown } | undefined)?.usage;
  if (!usage || typeof usage !== "object") return undefined;
  const u = usage as Record<string, unknown>;
  const num = (v: unknown): number | undefined =>
    typeof v === "number" && Number.isFinite(v) ? v : undefined;
  const inputTokens = num(u.inputTokens);
  const outputTokens = num(u.outputTokens);
  if (inputTokens == null && outputTokens == null) return undefined;
  const computed = computeTurnCost(
    {
      inputTokens,
      outputTokens,
      cachedInputTokens: num(u.cachedInputTokens),
      cacheWriteTokens: num(u.cacheWriteTokens),
    },
    modelId,
    providerId,
  );
  return computed
    ? { kind: "priced", usd: computed.usd, current: true }
    : modelId
      ? { kind: "unpriced" }
      : undefined;
}

/**
 * The turn's steps across every request, in order, from the persisted
 * segment ledger — the ONLY source the step chain renders from. No live
 * estimate, no client-side count: a number in the chain is a number the
 * provider billed (`metadata.segments[].steps[].inputTokens`). Rows
 * persisted before per-step context existed carry `inputTokens: null` and
 * render without a context figure rather than with a guess.
 */
type StepChainRow = TurnStepSummary & { request: number };

function extractStepChain(
  metadata: Record<string, unknown> | undefined,
): StepChainRow[] {
  const m = metadata as { segments?: unknown; segment?: unknown } | undefined;
  // A LIVE message carries this request's record as `segment` (singular,
  // from the route's finish part); the accumulated `segments[]` exists once
  // the binding hook has folded the turn. Read both — the persisted list
  // first, then the live record if it is not already in it — so the chain
  // opens during the turn, not only after a reload (owner, 2026-09-22).
  const list: unknown[] = Array.isArray(m?.segments) ? [...m.segments] : [];
  const live = readTurnSegment(m?.segment);
  if (live && !list.some((raw) => readTurnSegment(raw)?.startedAt === live.startedAt)) {
    list.push(m?.segment);
  }
  const rows: StepChainRow[] = [];
  list.forEach((raw, i) => {
    const seg = readTurnSegment(raw);
    if (!seg) return;
    for (const step of seg.steps) rows.push({ ...step, request: i + 1 });
  });
  return rows;
}

/** Compact token figure for the chain: 48,512 → "48.5k". */
function formatTokensShort(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n);
}

/**
 * The expandable step chain. Each row: request·step, the tools it called,
 * the context it read, what it wrote, its cache hit — and a fold marker
 * whenever the context is SMALLER than the previous step's, so a drop in
 * the meter is legible as the fold working rather than as a glitch.
 */
function StepChain({ steps }: { steps: StepChainRow[] }) {
  return (
    <div className="mt-1 max-h-56 overflow-auto border-t border-black/10 dark:border-white/10 pt-1">
      <div className="mb-0.5 text-[9px] uppercase tracking-wide text-gray-400 dark:text-gray-500">
        steps · context read per step
      </div>
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].inputTokens : null;
        const folded =
          s.inputTokens != null && prev != null && s.inputTokens < prev
            ? prev - s.inputTokens
            : null;
        const cachePct =
          s.inputTokens != null && s.inputTokens > 0 && s.cachedInputTokens != null
            ? Math.round((100 * s.cachedInputTokens) / s.inputTokens)
            : null;
        return (
          <div
            key={i}
            className="flex items-baseline gap-1.5 whitespace-nowrap py-px text-[10px] leading-snug"
          >
            <span className="w-8 shrink-0 tabular-nums text-gray-400 dark:text-gray-500">
              {s.request}.{i + 1}
            </span>
            <span className="min-w-0 flex-1 truncate text-gray-600 dark:text-gray-300">
              {s.tools.length > 0 ? s.tools.join(", ") : s.finishReason === "stop" ? "reply" : "—"}
            </span>
            <span className="shrink-0 tabular-nums text-gray-700 dark:text-gray-200">
              {s.inputTokens != null ? formatTokensShort(s.inputTokens) : "·"}
            </span>
            <span className="w-9 shrink-0 text-right tabular-nums text-gray-400 dark:text-gray-500">
              {s.outputTokens != null ? `+${formatTokensShort(s.outputTokens)}` : ""}
            </span>
            <span className="w-8 shrink-0 text-right tabular-nums text-gray-400 dark:text-gray-500">
              {cachePct != null ? `${cachePct}%` : ""}
            </span>
            <span className="w-12 shrink-0 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
              {folded != null ? `−${formatTokensShort(folded)}` : ""}
            </span>
          </div>
        );
      })}
      <div className="mt-0.5 text-[9px] text-gray-400 dark:text-gray-500">
        context · +output · cache hit · folded
      </div>
    </div>
  );
}

/** Human duration: "0.8s", "12s", "1m 05s". */
function formatDuration(ms: number): string {
  const totalSec = ms / 1000;
  if (totalSec < 1) return `${ms}ms`;
  if (totalSec < 60) return `${totalSec < 10 ? totalSec.toFixed(1) : Math.round(totalSec)}s`;
  const m = Math.floor(totalSec / 60);
  const s = Math.round(totalSec % 60);
  return `${m}m ${s.toString().padStart(2, "0")}s`;
}

/** Gap between the avatar and its detail card, on whichever side it lands. */
const GAP = 6;
/** Keep the card this far clear of every viewport edge. */
const VIEWPORT_PADDING = 8;

function AssistantAvatar({
  providerId,
  modelId,
  metadata,
  sessionUsage,
}: {
  providerId?: string | null;
  modelId?: string | null;
  metadata?: Record<string, unknown>;
  sessionUsage?: SessionUsage | null;
}) {
  // The avatar's own rect, captured on hover. This is the MEASURE-phase
  // anchor: the tooltip first renders here hidden so it can be measured, then
  // `tooltipPosition` takes over with a boundary-aware placement.
  const [tooltipAnchor, setTooltipAnchor] = useState<{
    top: number;
    bottom: number;
    left: number;
  } | null>(null);
  const [tooltipPosition, setTooltipPosition] =
    useState<CalculatedPosition | null>(null);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [portalReady, setPortalReady] = useState(false);
  // Click pins the card open with the step chain expanded (owner design,
  // 2026-09-21): hover is a glance — provider, model, the headline numbers
  // and a one-line hint; click is the inspection surface. While pinned the
  // card ignores mouse-leave and closes on a second click or Escape.
  const [pinned, setPinned] = useState(false);
  // Mirrored into a ref for the mouse-leave handler (stable identity, reads
  // the latest value) — written in an effect, never during render.
  const pinnedRef = useRef(false);
  useEffect(() => {
    pinnedRef.current = pinned;
  }, [pinned]);

  const theme = getProviderTheme(providerId, useResolvedTheme());
  const provider = PROVIDER_CATALOG.find((p) => p.id === providerId);
  const model = provider?.models.find((m) => m.id === modelId);
  const providerName = provider?.name ?? "AI assistant";
  const modelName = model?.name ?? modelId ?? null;
  const usage = useMemo(() => extractUsage(metadata), [metadata]);
  const durationMs = useMemo(() => extractDurationMs(metadata), [metadata]);
  const cost = useMemo(
    () => extractCostDisplay(metadata, providerId, modelId),
    [metadata, providerId, modelId],
  );
  const steps = useMemo(() => extractStepChain(metadata), [metadata]);
  // The headline: the LATEST step's context — what the model read on its
  // last call — never the segment sum (a two-step request reports 2× the
  // context) and never the turn total (which only ever grows).
  const latestContext = useMemo(() => {
    for (let i = steps.length - 1; i >= 0; i--) {
      const v = steps[i].inputTokens;
      if (v != null) return v;
    }
    return null;
  }, [steps]);

  useEffect(() => {
    if (!pinned) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPinned(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pinned]);

  useEffect(() => {
    // One-shot SSR/hydration boundary marker so we only render the
    // portal once `document.body` is present. The React Compiler flags
    // "setState in effect" defensively here; this is the same one-shot
    // pattern used by the right-sidebar hydration hook, not a render-
    // synchronization bug.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot post-mount marker
    setPortalReady(typeof document !== "undefined");
  }, []);

  const handleEnter = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      // Anchor to the avatar, aligned to its left — keeps the tooltip at the
      // hover point instead of drifting off to the right in narrow surfaces
      // like the browser side panel. Both vertical edges are kept so the
      // positioning pass below can place the card above as well as below.
      setTooltipAnchor({
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
      });
    }, 1000);
  }, []);

  const handleLeave = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (pinnedRef.current) return;
    setTooltipAnchor(null);
    setTooltipPosition(null);
  }, []);

  const handleClick = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (pinnedRef.current) {
      setPinned(false);
      setTooltipAnchor(null);
      setTooltipPosition(null);
      return;
    }
    const rect = anchorRef.current?.getBoundingClientRect();
    if (!rect) return;
    setPinned(true);
    // Re-anchor so the positioning pass re-measures the (taller) pinned card.
    setTooltipPosition(null);
    setTooltipAnchor({ top: rect.top, bottom: rect.bottom, left: rect.left });
  }, []);

  // Two-phase measure-then-position, the same shape ContextMenu uses
  // (components/content/context-menu/ContextMenu.tsx:503-526): the card renders
  // hidden at the raw anchor for one tick, gets measured, then
  // `calculateMenuPosition` places it with viewport-edge detection.
  //
  // Without this the card was anchored once at `rect.bottom + 6`, downward
  // only. In a long chat the newest avatar sits near the bottom of the scroll
  // container, so that landed below the viewport — and because the portal is
  // `position: fixed`, nothing clipped it to reveal the problem; it was simply
  // painted off-screen.
  useEffect(() => {
    if (!tooltipAnchor) return;
    const timeoutId = setTimeout(() => {
      const el = tooltipRef.current;
      if (!el) return;
      const { width, height } = el.getBoundingClientRect();

      // Choose the side before delegating, so the 6px gap is preserved
      // whichever way it goes: `calculateMenuPosition` anchors the card's top
      // at the trigger point when placing below and its bottom at the trigger
      // point when placing above, so each side needs its own trigger edge.
      // Everything else — horizontal flip, edge shifting, the fallback when
      // neither side fits — comes from the shared utility.
      const fitsBelow =
        tooltipAnchor.bottom + GAP + height + VIEWPORT_PADDING <=
        window.innerHeight;

      setTooltipPosition(
        calculateMenuPosition({
          triggerPosition: {
            x: tooltipAnchor.left,
            y: fitsBelow
              ? tooltipAnchor.bottom + GAP
              : tooltipAnchor.top - GAP,
          },
          menuDimensions: { width, height },
          viewportPadding: VIEWPORT_PADDING,
          preferredPlacementX: "right",
          preferredPlacementY: fitsBelow ? "bottom" : "top",
        }),
      );
    }, 0);
    return () => clearTimeout(timeoutId);
  }, [tooltipAnchor]);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <div
      ref={anchorRef}
      className="shrink-0"
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
      onClick={handleClick}
      role="button"
      tabIndex={0}
      aria-expanded={pinned}
      aria-label="Turn usage — click for the step chain"
      title={pinned ? undefined : "click for steps"}
    >
      <div
        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full"
        style={{
          background: theme.bubbleTint,
          color: theme.brandColor,
          border: `1px solid ${theme.brandColor}33`,
        }}
      >
        <Bot className="h-4 w-4" />
      </div>
      {portalReady && tooltipAnchor &&
        createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            // Fixed positioning relative to the viewport — no ancestor
            // overflow / transform can clip or reflow this. Until the measure
            // pass lands, render at the raw anchor but hidden, so the card is
            // never briefly visible in the wrong place.
            style={{
              position: "fixed",
              zIndex: 9999,
              ...(tooltipPosition
                ? { top: tooltipPosition.y, left: tooltipPosition.x }
                : {
                    top: tooltipAnchor.bottom + GAP,
                    left: tooltipAnchor.left,
                    visibility: "hidden" as const,
                  }),
            }}
            className={`${pinned ? "pointer-events-auto min-w-[20rem]" : "pointer-events-none"} whitespace-nowrap rounded-md border border-black/10 bg-white text-gray-700 dark:border-white/10 dark:bg-[#1a1a1a] dark:text-gray-200 px-2.5 py-1.5 text-[10px] shadow-xl`}
          >
            <div className="flex items-center gap-1.5">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: theme.brandColor }}
              />
              <span className="font-medium">{providerName}</span>
            </div>
            {modelName && (
              <div className="mt-0.5 text-gray-500 dark:text-gray-400">
                {modelName}
              </div>
            )}
            {/* Headline: the latest step's CONTEXT — what the model last
                read — from the persisted step ledger. The turn total below
                stays for cost; this is the number to watch for leanness. */}
            {latestContext != null && (
              <div className="mt-1 border-t border-black/10 dark:border-white/10 pt-1 text-gray-500">
                <span className="text-gray-500">context</span>{" "}
                <span className="tabular-nums text-gray-700 dark:text-gray-300">
                  {latestContext.toLocaleString()}
                </span>
                <span className="text-gray-400 dark:text-gray-500">
                  {" "}
                  · latest step{steps.length > 1 ? ` of ${steps.length}` : ""}
                </span>
              </div>
            )}
            {usage && (usage.inputTokens != null || usage.outputTokens != null) && (
              <div className="mt-1 flex items-center gap-2 border-t border-black/10 dark:border-white/10 pt-1 text-gray-500">
                {usage.inputTokens != null && (
                  <span>
                    <span className="text-gray-500">in</span>{" "}
                    <span className="tabular-nums text-gray-700 dark:text-gray-300">
                      {usage.inputTokens.toLocaleString()}
                    </span>
                  </span>
                )}
                {usage.outputTokens != null && (
                  <span>
                    <span className="text-gray-500">out</span>{" "}
                    <span className="tabular-nums text-gray-700 dark:text-gray-300">
                      {usage.outputTokens.toLocaleString()}
                    </span>
                  </span>
                )}
                {durationMs != null && (
                  <span title="Generation time">
                    <span className="text-gray-500">took</span>{" "}
                    <span className="tabular-nums text-gray-700 dark:text-gray-300">
                      {formatDuration(durationMs)}
                    </span>
                  </span>
                )}
              </div>
            )}
            {/* Duration alone (no token usage reported by the provider) still
                shows, so the turn's cost-in-time is always visible. */}
            {(!usage || (usage.inputTokens == null && usage.outputTokens == null)) &&
              durationMs != null && (
                <div className="mt-1 flex items-center gap-2 border-t border-black/10 dark:border-white/10 pt-1 text-gray-500">
                  <span title="Generation time">
                    <span className="text-gray-500">took</span>{" "}
                    <span className="tabular-nums text-gray-700 dark:text-gray-300">
                      {formatDuration(durationMs)}
                    </span>
                  </span>
                </div>
              )}
            {/* Estimated cost (COST-METERING-PLAN.md). Unpriced models say
                so explicitly — an unknown price must never render as $0. */}
            {cost && (
              <div className="mt-1 border-t border-black/10 dark:border-white/10 pt-1 text-gray-500">
                {cost.kind === "priced" ? (
                  <span>
                    <span className="text-gray-500">est. cost</span>{" "}
                    <span className="tabular-nums text-gray-700 dark:text-gray-300">
                      {cost.usd > 0 && cost.usd < 0.001
                        ? "<$0.001"
                        : formatUsdEstimate(cost.usd)}
                    </span>
                    {cost.current && (
                      <span className="text-gray-400 dark:text-gray-500">
                        {" "}
                        (current rates)
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="text-gray-400 dark:text-gray-500">
                    cost n/a — no price entry for this model
                  </span>
                )}
              </div>
            )}
            {/* Session cumulative (P3 owner ask): the turn's numbers in
                context of the whole chat — a big turn total reads as part
                of a priced whole, not one alarming figure. */}
            {sessionUsage && sessionUsage.turns > 1 && (
              <div className="mt-1 border-t border-black/10 dark:border-white/10 pt-1 text-gray-500">
                <span className="text-gray-500">session</span>{" "}
                <span className="tabular-nums text-gray-700 dark:text-gray-300">
                  {sessionUsage.turns} turns ·{" "}
                  {(
                    sessionUsage.inputTokens + sessionUsage.outputTokens
                  ).toLocaleString()}{" "}
                  tokens
                </span>
                {sessionUsage.totalUsd > 0 && (
                  <span>
                    {" "}
                    <span className="text-gray-500">· est.</span>{" "}
                    <span className="tabular-nums text-gray-700 dark:text-gray-300">
                      {sessionUsage.totalUsd < 0.001
                        ? "<$0.001"
                        : formatUsdEstimate(sessionUsage.totalUsd)}
                    </span>
                    {sessionUsage.unpricedTurns > 0 && (
                      <span className="text-gray-400 dark:text-gray-500">
                        {" "}
                        (+{sessionUsage.unpricedTurns} unpriced)
                      </span>
                    )}
                  </span>
                )}
              </div>
            )}
            {/* Hover: a one-line hint that there is more. Click: the chain. */}
            {steps.length > 0 && !pinned && (
              <div className="mt-1 border-t border-black/10 dark:border-white/10 pt-1 text-gray-400 dark:text-gray-500">
                click for steps ({steps.length})
              </div>
            )}
            {pinned && steps.length > 0 && <StepChain steps={steps} />}
            {pinned && (
              <div className="mt-1 text-[9px] text-gray-400 dark:text-gray-500">
                click the avatar or press Esc to close
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * Scribe action chip (SCRIBE-PLAN §5). States: settled → `reverting` →
 * `reverted` (or stays settled with an inline error — never flips silently).
 * The undo payload rides in the tool output and is echoed back to
 * /api/ai/scribe/undo (folder-assist precedent: nothing pending server-side).
 */
function ScribeActionChip({ action }: { action: ScribeAction }) {
  const [state, setState] = useState<"settled" | "reverting" | "reverted">("settled");
  const [error, setError] = useState<string | null>(null);
  const base =
    "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs";
  const tone =
    state === "reverted"
      ? "border-black/10 bg-black/[0.03] text-gray-500 line-through dark:border-white/10 dark:bg-white/5 dark:text-gray-400"
      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200";

  const undo = async (payload: Record<string, unknown>) => {
    setState("reverting");
    setError(null);
    try {
      const res = await fetch("/api/ai/scribe/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `Undo failed (${res.status})`);
      setState("reverted");
      window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
      toast.success("Undone");
    } catch (e) {
      setState("settled");
      setError(e instanceof Error ? e.message : "Undo failed");
    }
  };

  if (action.kind === "rows") {
    const r = action.receipt;
    const n = r.rowIds.length;
    const verb = r.operation === "inserted" ? "Added" : "Updated";
    return (
      <span className={`${base} ${tone}`} title={r.directness}>
        <span>
          {state === "reverted" ? `Removed ${n} row${n === 1 ? "" : "s"} from` : `${verb} ${n} row${n === 1 ? "" : "s"} in`}{" "}
          <MentionPill title={r.tableTitle} contentId={r.tableId} />
        </span>
        {r.operation === "inserted" && state !== "reverted" && (
          <button
            type="button"
            disabled={state === "reverting"}
            onClick={() => undo({ kind: "rows", tableId: r.tableId, rowIds: r.rowIds })}
            className="font-semibold underline underline-offset-2 disabled:opacity-50"
          >
            {state === "reverting" ? "Undoing…" : "Undo"}
          </button>
        )}
        {error && <span className="text-red-600 dark:text-red-400">{error}</span>}
      </span>
    );
  }
  if (action.kind === "reorganize") {
    const r = action.receipt;
    const n = r.moves.length;
    const where =
      r.destination === undefined ? "within their folders" : r.destination ? `to ${r.destination.title}` : "to the root";
    return (
      <span className={`${base} ${tone}`}>
        <span>
          {state === "reverted" ? "Moved back" : `Moved ${n} item${n === 1 ? "" : "s"} ${where}`}
        </span>
        {state !== "reverted" && (
          <button
            type="button"
            disabled={state === "reverting"}
            onClick={() =>
              undo({
                kind: "reorganize",
                moves: r.moves.map((m) => ({ contentId: m.contentId, fromParentId: m.fromParentId, prevOrder: m.prevOrder })),
              })
            }
            className="font-semibold underline underline-offset-2 disabled:opacity-50"
          >
            {state === "reverting" ? "Undoing…" : "Undo"}
          </button>
        )}
        {error && <span className="text-red-600 dark:text-red-400">{error}</span>}
      </span>
    );
  }
  const r = action.receipt;
  return (
    <span className={`${base} border-blue-500/30 bg-blue-500/10 text-blue-800 dark:text-blue-200`}>
      <span>
        Chat opened in <MentionPill title={r.targetTitle} contentId={r.targetId} />
      </span>
      {r.contentNodeId && (
        <button
          type="button"
          onClick={() => useContentStore.getState().setSelectedContentId(r.contentNodeId!)}
          className="font-semibold underline underline-offset-2"
        >
          Open
        </button>
      )}
    </span>
  );
}

/** Clickable mention pill — navigates to the referenced content */
function MentionPill({ title, contentId }: { title: string; contentId: string }) {
  // A column mention (`column:<id>`) names part of a table, not a content
  // node — it has nothing of its own to open.
  const isColumn = parseColumnAnchor(contentId) !== null;
  return (
    <button
      type="button"
      onClick={() => {
        if (isColumn) return;
        useContentStore.getState().setSelectedContentId(contentId);
      }}
      title={isColumn ? "Database column — the AI reads its description" : undefined}
      // Same data contract as the composer's pills, so a copy from a bubble
      // serializes to `@[Title](id)` (serializeSelectionForCopy).
      data-mention="true"
      data-label={title}
      data-id={contentId}
      className="inline-flex items-center gap-0.5 rounded bg-blue-500/15 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 px-1.5 py-0.5 text-xs font-medium hover:bg-blue-500/25 dark:hover:bg-blue-500/30 transition-colors cursor-pointer"
    >
      @{title}
    </button>
  );
}

/** Parse an image payload from a tool result string */
function parseImagePayload(result: unknown): ImagePayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__imagePayload"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__imagePayload) return parsed as ImagePayload;
  } catch {
    // not valid JSON
  }
  return null;
}

/** Parse an audio payload from a generate_speech tool result string */
function parseAudioPayload(result: unknown): AudioPayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__audioPayload"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__audioPayload) return parsed as AudioPayload;
  } catch {
    // not valid JSON
  }
  return null;
}

/** Parse a note payload (create_note / update_note) from a tool result. */
function parseNotePayload(result: unknown): NotePayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__notePayload"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__notePayload) return parsed as NotePayload;
  } catch {
    /* not valid JSON */
  }
  return null;
}

/** Parse a column-options proposal from a propose_column_options result. */
function parseOutputDatabaseProposal(
  result: unknown
): OutputDatabaseProposalPayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__outputDatabaseProposal"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__outputDatabaseProposal) {
      return parsed as OutputDatabaseProposalPayload;
    }
  } catch {
    /* not valid JSON */
  }
  return null;
}


/**
 * A proposal sentinel this build has no card for.
 *
 * Every propose_* tool returns `{"__<something>Proposal": true, ...}` and a
 * matching card renders it. When the SERVER is ahead of the browser — a tab
 * opened before a deploy — the sentinel arrives for a card that does not
 * exist in the loaded bundle, and the turn's whole point vanishes: the model
 * says "a review card is now available" and the user sees raw JSON, or
 * nothing they recognize.
 *
 * Returns the sentinel's name so that case can SAY so. Silence here cost a
 * production session (2026-09-12) that read as a feature failure.
 */
function detectUnknownProposal(result: unknown): string | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes("Proposal\"")) return null;
  try {
    const parsed = JSON.parse(str) as Record<string, unknown>;
    const key = Object.keys(parsed).find(
      (k) => k.startsWith("__") && k.endsWith("Proposal") && parsed[k] === true
    );
    return key ?? null;
  } catch {
    return null;
  }
}

/** "__linkedDatabasesProposal" → "linked databases". */
function readableProposalName(sentinel: string): string {
  return sentinel
    .replace(/^__/, "")
    .replace(/Proposal$/, "")
    .replace(/([A-Z])/g, " $1")
    .trim()
    .toLowerCase();
}

function parseLinkedDatabasesProposal(
  result: unknown
): LinkedDatabasesProposalPayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__linkedDatabasesProposal"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__linkedDatabasesProposal) {
      return parsed as LinkedDatabasesProposalPayload;
    }
  } catch {
    /* not valid JSON */
  }
  return null;
}

function parseDatabaseColumnsProposal(
  result: unknown
): DatabaseColumnsProposalPayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__databaseColumnsProposal"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__databaseColumnsProposal) {
      return parsed as DatabaseColumnsProposalPayload;
    }
  } catch {
    /* not valid JSON */
  }
  return null;
}

function parseColumnChangesProposal(
  result: unknown
): ColumnChangesProposalPayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__columnChangesProposal"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__columnChangesProposal) {
      return parsed as ColumnChangesProposalPayload;
    }
  } catch {
    /* not valid JSON */
  }
  return null;
}

function parseColumnOptionsProposal(
  result: unknown
): ColumnOptionsProposalPayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__columnOptionsProposal"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__columnOptionsProposal) {
      return parsed as ColumnOptionsProposalPayload;
    }
  } catch {
    /* not valid JSON */
  }
  return null;
}

/** Parse a deck proposal payload from a propose_deck tool result. */
function parseDeckProposal(result: unknown): DeckProposalPayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__deckProposal"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__deckProposal) return parsed as DeckProposalPayload;
  } catch {
    /* not valid JSON */
  }
  return null;
}

/** Parse a card proposal payload from a propose_cards tool result. */
function parseDeckWithCardsProposal(result: unknown): DeckWithCardsProposalPayload | null {
  if (result === undefined) return null;
  const str = typeof result === "string" ? result : JSON.stringify(result);
  if (!str.includes('"__deckWithCardsProposal"')) return null;
  try {
    const parsed = JSON.parse(str);
    if (parsed.__deckWithCardsProposal) return parsed as DeckWithCardsProposalPayload;
  } catch {
    /* not valid JSON */
  }
  return null;
}

/**
 * Tool call indicator bubble — collapsed-by-default disclosure.
 *
 * The previous implementation dumped a 200-char slice of the raw tool
 * output directly into the bubble, which looks chaotic when tools
 * return concatenated text (e.g. `read_first_chunk` returns the doc's
 * stripped text). The new design:
 *
 *   - Header row: status icon, tool name, one-line summary chip
 *     (e.g. "425 chars" / "12 items" / "ok"), chevron disclosure.
 *   - Body (hidden until expanded): monospace pre-block with proper
 *     wrapping, a max-height scroll, and a copy-to-clipboard button.
 *
 * The summary chip is derived heuristically from the result shape
 * (string length, array length, object keys, edit-payload action)
 * so the user sees *something* informative without expanding.
 */

/**
 * Approval card for `needsApproval` tool pauses (AI v3 core S1).
 *
 * The tool loop is parked in `approval-requested` state server-side; the
 * user's Approve/Reject answers via useChat's addToolApprovalResponse and
 * the engine's sendAutomaticallyWhen re-sends so the loop resumes. The
 * card shows the tool's input so the user knows exactly what they are
 * approving. After responding it collapses to a status line — the SDK
 * flips the part to approval-responded on the next render, but keeping
 * local state makes the transition instant.
 */
/**
 * Tri-verdict phase checkpoint (AI v3 core S4d, umbrella "Approvals,
 * verdicts & background runs"). Maps natively onto SDK approvals:
 * Approve → approved; Revise → denied + reason (the model redoes the
 * phase incorporating it); Approve with tweaks → approved + reason (the
 * model applies the changes, then continues). Free text still works —
 * this card just formalizes the common verdicts.
 */
function PhaseCheckpointCard({
  input,
  approvalId,
  onRespond,
  expired = false,
}: {
  input: unknown;
  approvalId: string;
  onRespond?: (opts: {
    id: string;
    approved: boolean;
    reason?: string;
  }) => void;
  expired?: boolean;
}) {
  const [mode, setMode] = useState<"idle" | "revise" | "tweaks">("idle");
  const [feedback, setFeedback] = useState("");
  const [verdict, setVerdict] = useState<string | null>(null);

  const data = (input ?? {}) as {
    phase?: string;
    summary?: string;
    artifacts?: string[];
    openQuestions?: string[];
    next?: string;
  };

  // Verdict channels (SDK constraint discovered 2026-07-18): approval
  // responses for client-executed tools are DROPPED from model messages —
  // only denial reasons reach the model (as execution-denied results). So
  // both feedback verdicts ride the denial channel with framing prefixes;
  // the model re-runs or adjusts, then checkpoints again (which also gives
  // tweaked phases a fresh ledger entry).
  const respond = (
    kind: "approve" | "revise" | "tweaks",
    feedbackText?: string,
  ) => {
    if (verdict || !onRespond) return;
    if (kind === "approve") {
      onRespond({ id: approvalId, approved: true });
      setVerdict("Approved — continuing…");
      return;
    }
    const framed =
      kind === "revise"
        ? `REVISE THIS PHASE — redo it incorporating this feedback, then call phase_checkpoint again: ${feedbackText}`
        : `APPROVED WITH TWEAKS — apply these changes to this phase's output, then call phase_checkpoint again: ${feedbackText}`;
    onRespond({ id: approvalId, approved: false, reason: framed });
    setVerdict(
      kind === "revise"
        ? "Revision requested — redoing the phase…"
        : "Tweaks sent — applying, then re-checkpointing…",
    );
  };

  return (
    <div className="rounded-lg border border-indigo-400/40 bg-indigo-500/[0.06] text-xs overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <ScrollText className="h-3 w-3 shrink-0 text-indigo-400" />
        <span className="font-medium text-gray-700 dark:text-gray-300 truncate">
          {data.phase
            ? `Phase checkpoint: ${data.phase}`
            : "Phase checkpoint"}
        </span>
      </div>
      {data.summary && (
        <div className="mx-3 mb-2 whitespace-pre-wrap text-[11px] leading-snug text-gray-600 dark:text-gray-400">
          {data.summary}
        </div>
      )}
      {(data.artifacts?.length ?? 0) > 0 && (
        <div className="mx-3 mb-2 text-[11px] text-gray-500 dark:text-gray-500">
          Artifacts: {data.artifacts!.join(" · ")}
        </div>
      )}
      {expired ? (
        <div className="px-3 pb-2 text-[11px] text-gray-500 dark:text-gray-400">
          Expired — the conversation moved on past this checkpoint.
        </div>
      ) : verdict ? (
        <div className="px-3 pb-2 text-[11px] text-gray-500 dark:text-gray-400">
          {verdict}
        </div>
      ) : (
        <>
          {mode !== "idle" && (
            <div className="mx-3 mb-2">
              <textarea
                autoFocus
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder={
                  mode === "revise"
                    ? "What should change? The phase will be redone with this feedback…"
                    : "What tweaks should be applied before continuing?"
                }
                className="w-full rounded-md border border-black/10 dark:border-white/15 bg-black/[0.03] dark:bg-white/[0.04] px-2 py-1.5 text-[11px] outline-none focus:border-indigo-400/50 min-h-[52px] resize-y"
              />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 px-3 pb-2">
            {mode === "idle" ? (
              <>
                <button
                  type="button"
                  onClick={() => respond("approve")}
                  disabled={!onRespond}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600/90 hover:bg-emerald-600 disabled:opacity-50 text-white px-2.5 py-1 text-[11px] font-medium transition-colors"
                >
                  <Check className="h-3 w-3" /> Approve
                </button>
                <button
                  type="button"
                  onClick={() => setMode("revise")}
                  disabled={!onRespond}
                  className="inline-flex items-center gap-1 rounded-md border border-black/10 dark:border-white/15 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-gray-700 dark:text-gray-300 transition-colors"
                >
                  <RotateCcw className="h-3 w-3" /> Revise
                </button>
                <button
                  type="button"
                  onClick={() => setMode("tweaks")}
                  disabled={!onRespond}
                  className="inline-flex items-center gap-1 rounded-md border border-black/10 dark:border-white/15 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-gray-700 dark:text-gray-300 transition-colors"
                >
                  <Pencil className="h-3 w-3" /> Approve with tweaks
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => respond(mode, feedback.trim())}
                  disabled={!onRespond || feedback.trim().length === 0}
                  className="inline-flex items-center gap-1 rounded-md bg-indigo-600/90 hover:bg-indigo-600 disabled:opacity-50 text-white px-2.5 py-1 text-[11px] font-medium transition-colors"
                >
                  <Check className="h-3 w-3" />
                  {mode === "revise" ? "Send revision" : "Approve with tweaks"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode("idle");
                    setFeedback("");
                  }}
                  className="rounded-md px-2 py-1 text-[11px] text-gray-500 dark:text-gray-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Approval previews (owner request 2026-07-18: "no JSON, or less JSON") ──
// Per-tool renderers show the action as it will actually LAND — a note
// preview for document tools, a graph summary for workflow tools, labeled
// rows otherwise. Raw JSON stays available in a collapsible <details> so
// nothing is hidden, just demoted.

const approvalMarkdownComponents: Components = {
  // Model-written content, drawn before the person has said yes: the same rule
  // as a reply, or the card itself would be the leak it exists to prevent.
  img: ({ src, alt }) => (
    <ReplyImage src={typeof src === "string" ? src : ""} alt={alt || ""} />
  ),
  h1: ({ children }) => (
    <div className="mt-1.5 text-[12px] font-bold">{children}</div>
  ),
  h2: ({ children }) => (
    <div className="mt-1.5 text-[11.5px] font-bold">{children}</div>
  ),
  h3: ({ children }) => (
    <div className="mt-1 text-[11px] font-semibold">{children}</div>
  ),
  p: ({ children }) => <p className="my-1">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-1 list-disc pl-4 space-y-0.5">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1 list-decimal pl-4 space-y-0.5">{children}</ol>
  ),
  code: ({ children }) => (
    <code className="rounded bg-black/[0.06] dark:bg-white/[0.08] px-1 text-[10.5px]">
      {children}
    </code>
  ),
  a: ({ children }) => <span className="underline">{children}</span>,
  table: ({ children }) => (
    <table className="my-1 text-[10.5px] border-collapse">{children}</table>
  ),
  th: ({ children }) => (
    <th className="border border-black/10 dark:border-white/10 px-1.5 py-0.5 text-left font-semibold">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-black/10 dark:border-white/10 px-1.5 py-0.5">
      {children}
    </td>
  ),
};

/** Collapsible raw JSON — the honest fallback, demoted not removed. */
function ApprovalRawJson({ args }: { args: unknown }) {
  const json = useMemo(() => {
    if (args === undefined || args === null) return null;
    try {
      return typeof args === "string" ? args : JSON.stringify(args, null, 2);
    } catch {
      return null;
    }
  }, [args]);
  if (!json) return null;
  return (
    <details className="mx-3 mb-2">
      <summary className="cursor-pointer text-[10.5px] text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 select-none">
        Raw JSON
      </summary>
      <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-black/[0.04] dark:bg-white/[0.05] px-2 py-1.5 text-[11px] leading-snug whitespace-pre-wrap break-words text-gray-600 dark:text-gray-400">
        {json}
      </pre>
    </details>
  );
}

/** Bare hostname (no www.) from a tool call's `url` arg, or "" if absent/bad. */
function hostFromToolArgs(args: unknown): string {
  if (!args || typeof args !== "object") return "";
  const url = (args as { url?: unknown }).url;
  if (typeof url !== "string" || !url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** camelCase / snake_case tool-arg key → a human "Spaced Label". */
function humanizeApprovalKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase());
}

/** Labeled key→value rows for shallow primitive args. */
function ApprovalFieldRows({ fields }: { fields: Array<[string, string]> }) {
  if (fields.length === 0) return null;
  return (
    <div className="mx-3 mb-1.5 space-y-0.5">
      {fields.map(([label, value]) => (
        <div key={label} className="flex gap-2 text-[11px]">
          <span className="shrink-0 w-28 text-gray-500 dark:text-gray-400">
            {label}
          </span>
          <span className="min-w-0 break-words text-gray-700 dark:text-gray-200">
            {value}
          </span>
        </div>
      ))}
    </div>
  );
}

function ApprovalPreview({
  toolName,
  args,
}: {
  toolName: string;
  args: unknown;
}) {
  const a = (
    typeof args === "object" && args !== null ? args : {}
  ) as Record<string, unknown>;
  const str = (key: string): string | undefined =>
    typeof a[key] === "string" && (a[key] as string).length > 0
      ? (a[key] as string)
      : undefined;

  // A page read nobody asked for by address. The whole address is shown,
  // unshortened: what it carries is the thing being approved.
  if (toolName === "read_page") {
    return (
      <div className="mx-3 mb-1.5 rounded-md border border-black/10 bg-white/70 px-3 py-1.5 text-[11px] leading-snug text-gray-700 dark:border-white/10 dark:bg-black/25 dark:text-gray-300">
        <div className="font-semibold">Open this web address?</div>
        <div className="mt-0.5 max-h-40 overflow-auto break-all">{str("url") ?? "(no address)"}</div>
        <div className="mt-1 text-gray-500 dark:text-gray-400">
          You didn&apos;t send it and a search didn&apos;t return it. The site sees everything in the address.
        </div>
      </div>
    );
  }

  if (toolName === "publish_site_theme") {
    return (
      <div className="mx-3 mb-1.5 rounded-md border border-black/10 bg-white/70 px-3 py-1.5 text-[11px] leading-snug dark:border-white/10 dark:bg-black/25">
        <div className="font-semibold">This changes your public site</div>
        <div className="mt-0.5 text-gray-500 dark:text-gray-400">
          Visitors see the new design right away. You can undo it in Settings → Sites &amp; Domains.
        </div>
      </div>
    );
  }

  // Bulk database read above the user's threshold (plan §4.1): the number
  // on the card is the number the model was quoted.
  if (toolName === "query_database") {
    return <QueryDatabaseApprovalPreview args={args} a={a} str={str} />;
  }

  // Document tools: render the note/document as it will actually look.
  if (
    toolName === "create_note" ||
    toolName === "update_note" ||
    toolName === "rename_note" ||
    toolName === "create_docx" ||
    toolName === "fill_docx_template"
  ) {
    return <DocumentApprovalPreview toolName={toolName} args={args} str={str} />;
  }

  // A workspace's description: the user approves the exact new text.
  if (toolName === "update_workspace_description") {
    return (
      <div className="mx-3 mb-1.5 rounded-md border border-black/10 bg-white/70 px-3 py-1.5 text-[11px] leading-snug dark:border-white/10 dark:bg-black/25">
        <div className="font-semibold">
          New description for &ldquo;{str("workspaceId") ?? "a workspace"}&rdquo;
        </div>
        <div className="mt-0.5 whitespace-pre-wrap">{str("description") ?? ""}</div>
        <div className="mt-0.5 text-gray-500 dark:text-gray-400">
          The old text is kept; you can restore it in Workspace settings.
        </div>
      </div>
    );
  }

  return <ApprovalPreviewRest toolName={toolName} args={args} a={a} str={str} />;
}

function QueryDatabaseApprovalPreview({
  args,
  a,
  str,
}: {
  args: unknown;
  a: Record<string, unknown>;
  str: (key: string) => string | undefined;
}) {
  const ref = str("databaseId");
  const fetchedTitle = useNodeTitle(ref);
  const label = fetchedTitle ?? (ref && !UUID_LIKE.test(ref) ? ref : null);
  {
    const budget = Number(a.budget);
    const cols = Array.isArray(a.columns)
      ? (a.columns as unknown[]).map(String).join(", ")
      : typeof a.columns === "string"
        ? a.columns
        : "index tier";
    return (
      <>
        <div className="mx-3 mb-1.5 rounded-md border border-black/10 dark:border-white/10 bg-white/70 dark:bg-black/25 px-3 py-2 text-[11px] leading-snug text-gray-700 dark:text-gray-300">
          <div className="text-[12.5px] font-semibold text-gray-800 dark:text-gray-200">
            Read {label ? `"${label}"` : "this database"} — up to{" "}
            {Number.isFinite(budget) ? budget.toLocaleString() : "?"} tokens
          </div>
          <div className="mt-0.5">Columns: {cols}</div>
          {str("search") && <div>Search: {str("search")}</div>}
          {str("lifetime") && <div>Kept: {str("lifetime")}</div>}
          <div className="mt-0.5 text-gray-500 dark:text-gray-400">
            Larger than your approval threshold (Settings → AI → Database read approval).
          </div>
        </div>
        <ApprovalRawJson args={args} />
      </>
    );
  }
}

function DocumentApprovalPreview({
  toolName,
  args,
  str,
}: {
  toolName: string;
  args: unknown;
  str: (key: string) => string | undefined;
}) {
  {
    const isTemplateFill = toolName === "fill_docx_template";
    const title =
      str("title") ?? str("fileName") ?? (isTemplateFill ? "(template's title)" : "(untitled)");
    const abstract = str("abstract");
    const content = str("content") ?? str("markdown");
    const templateValues =
      isTemplateFill &&
      args &&
      typeof args === "object" &&
      typeof (args as { values?: unknown }).values === "object" &&
      (args as { values?: unknown }).values !== null
        ? ((args as { values: Record<string, unknown> }).values)
        : null;
    return (
      <>
        <div className="mx-3 mb-1.5 rounded-md border border-black/10 dark:border-white/10 bg-white/70 dark:bg-black/25 px-3 py-2">
          <div className="text-[12.5px] font-semibold text-gray-800 dark:text-gray-200">
            {title}
            {(toolName === "create_docx" || isTemplateFill) && (
              <span className="ml-1.5 text-[10px] font-normal text-gray-500">
                {isTemplateFill ? ".docx · from your template" : ".docx"}
              </span>
            )}
          </div>
          {abstract && (
            <div className="mt-0.5 text-[11px] italic text-gray-500 dark:text-gray-400">
              {abstract}
            </div>
          )}
          {templateValues && (
            <div className="mt-1.5 max-h-52 overflow-auto border-t border-black/[0.06] dark:border-white/[0.08] pt-1.5 text-[11px] leading-snug text-gray-700 dark:text-gray-300">
              <TemplateValuesPreview values={templateValues} />
            </div>
          )}
          {content && (
            <div className="mt-1.5 max-h-52 overflow-auto border-t border-black/[0.06] dark:border-white/[0.08] pt-1.5 text-[11px] leading-snug text-gray-700 dark:text-gray-300">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={approvalMarkdownComponents}
              >
                {content}
              </ReactMarkdown>
            </div>
          )}
        </div>
        <ApprovalRawJson args={args} />
      </>
    );
  }

}

/**
 * The values a template fill will pour into the user's layout, as a
 * field list — what the approval decides on. Empty required fields are
 * the thing to look for, so empties render as a visible "—" rather than
 * vanishing. Depth-limited: a resume is header/experience[]/bullets[].
 */
function TemplateValuesPreview({ values }: { values: Record<string, unknown> }) {
  const renderScalar = (v: unknown): string => {
    if (v === null || v === undefined || v === "") return "—";
    if (typeof v === "object" && v !== null && "url" in (v as Record<string, unknown>)) {
      const link = v as { text?: unknown; url?: unknown };
      return `${typeof link.text === "string" && link.text ? link.text : String(link.url)} ↗`;
    }
    const s = String(v);
    return s.length > 160 ? `${s.slice(0, 157)}…` : s;
  };
  const isLink = (v: unknown): boolean =>
    typeof v === "object" && v !== null && !Array.isArray(v) && "url" in (v as Record<string, unknown>);
  const renderEntries = (obj: Record<string, unknown>, depth: number, prefix: string): React.ReactNode[] =>
    Object.entries(obj).flatMap<React.ReactNode>(([key, v]) => {
      const label = prefix ? `${prefix}.${key}` : key;
      if (Array.isArray(v)) {
        return [
          <div key={label} className="mt-1 font-medium text-gray-800 dark:text-gray-200">
            {label} <span className="font-normal text-gray-500">({v.length})</span>
          </div>,
          ...v.slice(0, 12).map((item, i) =>
            item && typeof item === "object" && !Array.isArray(item) && !isLink(item) && depth < 3 ? (
              <div key={`${label}[${i}]`} className="ml-3 border-l border-black/[0.08] dark:border-white/10 pl-2">
                {renderEntries(item as Record<string, unknown>, depth + 1, "")}
              </div>
            ) : (
              <div key={`${label}[${i}]`} className="ml-3">
                • {renderScalar(item)}
              </div>
            ),
          ),
          ...(v.length > 12 ? [<div key={`${label}-more`} className="ml-3 text-gray-500">…{v.length - 12} more</div>] : []),
        ];
      }
      if (v && typeof v === "object" && !isLink(v) && depth < 3) {
        return renderEntries(v as Record<string, unknown>, depth + 1, label);
      }
      return [
        <div key={label}>
          <span className="text-gray-500">{label}:</span> {renderScalar(v)}
        </div>,
      ];
    });
  return <>{renderEntries(values, 0, "")}</>;
}

function ApprovalPreviewRest({
  toolName,
  args,
  a,
  str,
}: {
  toolName: string;
  args: unknown;
  a: Record<string, unknown>;
  str: (key: string) => string | undefined;
}) {
  // Workflow authoring: graph summary, not the graph JSON.
  if (toolName === "propose_workflow" || toolName === "update_workflow") {
    const graph = (
      typeof a.graph === "object" && a.graph !== null ? a.graph : {}
    ) as {
      nodes?: Array<{ id?: string; type?: string; label?: string }>;
      edges?: unknown[];
    };
    const nodes = Array.isArray(graph.nodes) ? graph.nodes : [];
    const edges = Array.isArray(graph.edges) ? graph.edges : [];
    const fields: Array<[string, string]> = [];
    const wfName = str("name") ?? str("newName");
    if (wfName) fields.push(["Name", wfName]);
    fields.push([
      "Engine",
      str("engine") ??
        (toolName === "propose_workflow" ? "n8n (default)" : "keeps current"),
    ]);
    fields.push([
      "Shape",
      `${nodes.length} node${nodes.length === 1 ? "" : "s"} · ${edges.length} connection${edges.length === 1 ? "" : "s"}`,
    ]);
    return (
      <>
        <ApprovalFieldRows fields={fields} />
        {nodes.length > 0 && (
          <div className="mx-3 mb-1.5 rounded-md border border-black/10 dark:border-white/10 bg-white/70 dark:bg-black/25 px-3 py-1.5 max-h-40 overflow-auto">
            {nodes.map((node, idx) => (
              <div
                key={node.id ?? idx}
                className="flex items-baseline gap-1.5 text-[11px] leading-relaxed"
              >
                <span className="text-gray-400 dark:text-gray-600">
                  {idx + 1}.
                </span>
                <span className="font-medium text-gray-700 dark:text-gray-300">
                  {node.label ?? node.id ?? "node"}
                </span>
                <span className="text-[10px] text-gray-500 dark:text-gray-500">
                  {node.type}
                </span>
              </div>
            ))}
          </div>
        )}
        <ApprovalRawJson args={args} />
      </>
    );
  }

  // Per-item iteration proposal (P3 owner ask): captureTo is the consent
  // surface — approving this card IS the permission to write rows — so it
  // renders first-class (database chip + admission rule), never buried in
  // raw JSON while the generic fields show.
  if (toolName === "propose_item_iteration") {
    // The schema accepts a bare string as an item's label (registry: "a
    // 20-item enumeration was rejected wholesale for being strings"), so the
    // card must read strings too — prod 2026-09-21 rendered 24 real job
    // titles as the word "item" because only objects were expected here.
    const items = Array.isArray(a.items)
      ? (a.items as Array<string | { label?: string; url?: string; title?: string; href?: string }>)
      : [];
    const itemText = (it: (typeof items)[number]): string =>
      typeof it === "string" ? it : (it.label ?? it.title ?? it.url ?? it.href ?? "item");
    const capture = (
      typeof a.captureTo === "object" && a.captureTo !== null
        ? a.captureTo
        : null
    ) as {
      database?: string;
      admission?: string;
      admissionNote?: string;
      columns?: string[];
      dedupeColumn?: string;
    } | null;
    const rowsPass = a.source === "database-rows";
    const fields: Array<[string, string]> = [];
    const objective = str("objective");
    if (objective) fields.push(["Objective", objective]);
    const quest = str("quest");
    // Quests are reused by default; a new one is the user's explicit call,
    // so the card says so where they approve it.
    if (quest) fields.push(["Quest", a.newQuest === true ? `${quest} — NEW quest` : quest]);
    fields.push([
      "Source",
      rowsPass
        ? "database rows — refinement pass, updates rows in place"
        : String(a.source ?? "items"),
    ]);
    const cap = typeof a.itemCap === "number" ? a.itemCap : undefined;
    const rowIdCount = Array.isArray(a.rowIds) ? a.rowIds.length : 0;
    const count = rowsPass
      ? rowIdCount > 0
        ? String(rowIdCount)
        : "all rows"
      : String(items.length);
    fields.push([
      "Items",
      `${count}${cap ? ` · cap ${cap}` : ""}${typeof a.batchSize === "number" ? ` · batches of ${a.batchSize}` : ""}`,
    ]);
    return (
      <>
        <ApprovalFieldRows fields={fields} />
        {capture && (
          <div className="mx-3 mb-1.5 rounded-md border border-sky-400/30 bg-sky-500/[0.07] px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
              <Table2 className="h-3 w-3 shrink-0" />
              <span className="truncate">
                Writes rows to &ldquo;{capture.database ?? "?"}&rdquo;
              </span>
            </div>
            <div className="mt-0.5 text-[11px] text-gray-600 dark:text-gray-400">
              Admission: {capture.admission ?? "all"}
              {capture.admissionNote ? ` — ${capture.admissionNote}` : ""}
            </div>
            {Array.isArray(capture.columns) && capture.columns.length > 0 && (
              <div className="mt-0.5 text-[11px] text-gray-600 dark:text-gray-400">
                Columns: {capture.columns.join(", ")}
              </div>
            )}
            {capture.dedupeColumn && (
              <div className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                Identity: {capture.dedupeColumn}
              </div>
            )}
          </div>
        )}
        {items.length > 0 && (
          <div className="mx-3 mb-1.5 rounded-md border border-black/10 dark:border-white/10 bg-white/70 dark:bg-black/25 px-3 py-1.5 max-h-40 overflow-auto">
            {items.map((it, idx) => (
              <div
                key={idx}
                className="flex items-baseline gap-1.5 text-[11px] leading-relaxed"
              >
                <span className="shrink-0 text-gray-400 dark:text-gray-500">
                  {idx + 1}.
                </span>
                <span className="truncate text-gray-700 dark:text-gray-200">
                  {itemText(it)}
                </span>
              </div>
            ))}
          </div>
        )}
        <ApprovalRawJson args={args} />
      </>
    );
  }

  // Generic: labeled rows for primitive fields, raw JSON for the rest.
  const fields: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(a)) {
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      const text = String(value);
      fields.push([
        humanizeApprovalKey(key),
        text.length > 140 ? `${text.slice(0, 140)}…` : text,
      ]);
    }
  }
  const hasComplexArgs = Object.values(a).some(
    (value) => typeof value === "object" && value !== null,
  );
  return (
    <>
      <ApprovalFieldRows fields={fields} />
      {(hasComplexArgs || fields.length === 0) && (
        <ApprovalRawJson args={args} />
      )}
    </>
  );
}

function ToolApprovalCard({
  toolName,
  args,
  approvalId,
  onRespond,
  expired = false,
  charterAttached,
  standingReads = [],
}: {
  toolName: string;
  args: unknown;
  approvalId: string;
  /** query_database reads in this message before the proposal (pinned for the run). */
  standingReads?: Array<{ table: string; rows: number; tokens: number }>;
  onRespond?: (opts: {
    id: string;
    approved: boolean;
    reason?: string;
  }) => void;
  /** Stale pause (message superseded) — render status, not buttons. */
  expired?: boolean;
  charterAttached?: boolean;
}) {
  const [responded, setResponded] = useState<"approved" | "rejected" | null>(
    null,
  );
  const prettyName = toolName.replace(/_/g, " ");

  const respond = (approved: boolean) => {
    if (responded || !onRespond) return;
    onRespond({ id: approvalId, approved });
    setResponded(approved ? "approved" : "rejected");
  };

  return (
    <div className="rounded-lg border border-amber-400/40 bg-amber-500/[0.06] text-xs overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-1.5">
        <ShieldAlert className="h-3 w-3 shrink-0 text-amber-500" />
        <span className="font-medium text-gray-700 dark:text-gray-300 truncate">
          Approval needed: {prettyName}
        </span>
      </div>
      <ApprovalPreview toolName={toolName} args={args} />
      {toolName === "propose_item_iteration" &&
        (standingReads.length > 0 || charterAttached) && (
          <div className="mx-3 mb-1.5 rounded-md border border-black/10 dark:border-white/10 bg-white/70 dark:bg-black/25 px-3 py-1.5 text-[11px] leading-snug text-gray-700 dark:text-gray-300">
            <div className="font-semibold">Standing context for this run</div>
            {standingReads.map((r, idx) => (
              <div key={idx}>
                • {r.table} — {r.rows} rows · {fmtTokens(r.tokens)} · read this turn
              </div>
            ))}
            {charterAttached && (
              <div>
                • Tables the charter declares as standing context (Reference
                tables on its master ledger) are read once and kept — each
                read&apos;s chip shows its size.
              </div>
            )}
            {standingReads.length > 0 && (
              <div className="mt-0.5 text-gray-500 dark:text-gray-400">
                {fmtTokens(standingReads.reduce((n, r) => n + r.tokens, 0))} are
                re-sent with every item. These reads stay until the
                run ends, then fold.
              </div>
            )}
          </div>
        )}
      {/* Pre-approval charter guard (owner foot-gun, hit three runs
          straight): a quest declared with NO charter attached runs as a
          legacy pass — no quest ledger, no dedup — and the model can only
          disclose that AFTER approval. Warn at the consent moment. */}
      {toolName === "propose_item_iteration" &&
        charterAttached === false &&
        typeof (args as { quest?: unknown } | null)?.quest === "string" && (
          <div className="mx-3 mb-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] leading-snug text-amber-800 dark:text-amber-300">
            <span className="font-semibold">
              No charter is attached to this chat
            </span>{" "}
            — the &ldquo;{String((args as { quest?: unknown }).quest)}&rdquo;
            quest will NOT be engaged: no quest-ledger writes, no
            cross-sitting dedup. Reject, attach the charter with /charter,
            and re-send — or approve to run charter-less.
          </div>
        )}
      {expired ? (
        <div className="px-3 pb-2 text-[11px] text-gray-500 dark:text-gray-400">
          Expired — this action never ran. Ask again if it&apos;s still wanted.
        </div>
      ) : responded === null ? (
        <div className="flex items-center gap-2 px-3 pb-2">
          <button
            type="button"
            onClick={() => respond(true)}
            disabled={!onRespond}
            className="inline-flex items-center gap-1 rounded-md bg-emerald-600/90 hover:bg-emerald-600 disabled:opacity-50 text-white px-2.5 py-1 text-[11px] font-medium transition-colors"
          >
            <Check className="h-3 w-3" /> Approve
          </button>
          <button
            type="button"
            onClick={() => respond(false)}
            disabled={!onRespond}
            className="inline-flex items-center gap-1 rounded-md border border-black/10 dark:border-white/15 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] disabled:opacity-50 px-2.5 py-1 text-[11px] font-medium text-gray-700 dark:text-gray-300 transition-colors"
          >
            <X className="h-3 w-3" /> Reject
          </button>
        </div>
      ) : (
        <div className="px-3 pb-2 text-[11px] text-gray-500 dark:text-gray-400">
          {responded === "approved" ? "Approved — resuming…" : "Rejected."}
        </div>
      )}
    </div>
  );
}

function ToolCallBubble({
  toolName,
  toolCallId,
  state,
  args,
  result,
  errorText,
  isRevertable = false,
  onRevertEdit,
  pinState = null,
  onRemoveFromContext,
}: {
  toolName: string;
  toolCallId?: string;
  state: string;
  args: unknown;
  result?: unknown;
  errorText?: string;
  /** Bulk database reads: pinned-run / pinned-chat / kept (plan §4.8). */
  pinState?: BulkReadFoldState | null;
  /** User context marks: stop carrying this result on the next request. */
  onRemoveFromContext?: () => void;
  isRevertable?: boolean;
  onRevertEdit?: (toolCallId: string) => void;
}) {
  // An AI-edited workspace description: the workspace list keeps its own copy, which
  // would show the old text until the next poll. One refetch when the edit lands
  // (the same fetch the sync poll runs; the workspace's `updatedAt` is untouched, so
  // no window reconciles its tabs), once per tool call.
  const refreshedWorkspacesRef = useRef(false);
  useEffect(() => {
    if (toolName !== "update_workspace_description" || state !== "output-available") return;
    if (refreshedWorkspacesRef.current) return;
    refreshedWorkspacesRef.current = true;
    refreshWorkspacesNow();
  }, [toolName, state]);
  const isRunning = state === "input-streaming" || state === "input-available";
  const hasResult = state === "output-available";
  const hasError = state === "output-error";
  const wasStopped =
    hasError && errorText?.startsWith("Stopped by the user") === true;
  const hasDetails = hasResult || (hasError && Boolean(errorText));
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [reverted, setReverted] = useState(false);

  // Canonical string form of the result for display + clipboard.
  const resultString = useMemo(() => {
    if (hasError) return errorText ?? null;
    if (!hasResult || result === undefined) return null;
    return typeof result === "string"
      ? result
      : JSON.stringify(result, null, 2);
  }, [hasError, hasResult, result, errorText]);

  // Rough token costs of this tool call, surfaced on the delayed hover
  // tooltip (owner ask, 2026-09-04). Two directions, both ESTIMATES and
  // labeled as such (providers report usage per request, never per call):
  // the RESULT is context weight for later requests; the ARGUMENTS are the
  // model's generated output for this call — the only per-call "output
  // tokens" that exist to attribute.
  //
  // Content-aware divisors (owner accuracy bar, 2026-09-04): BPE
  // tokenizers average ~4 chars/token on prose but ~3.3 on compact JSON
  // (punctuation/keys fragment) and ~3.7 on pretty-printed JSON (indent
  // runs collapse). This puts mixed payloads at roughly ±15-20% vs the
  // flat /4's ±30%-biased-low; anything tighter needs a bundled
  // tokenizer, which a tooltip does not justify.
  const approxResultTokens = useMemo(() => {
    const s = resultString;
    if (!s) return null;
    const divisor = s.startsWith("{") || s.startsWith("[")
      ? s.includes("\n  ")
        ? 3.7 // pretty-printed JSON
        : 3.3 // compact JSON
      : 4.0; // prose-ish
    return s.length > 0 ? Math.max(1, Math.round(s.length / divisor)) : null;
  }, [resultString]);
  const approxArgsTokens = useMemo(() => {
    if (args === undefined || args === null) return null;
    try {
      const s = typeof args === "string" ? args : JSON.stringify(args);
      if (!s || s.length <= 2) return null;
      const divisor = s.startsWith("{") || s.startsWith("[") ? 3.3 : 4.0;
      return Math.max(1, Math.round(s.length / divisor));
    } catch {
      return null;
    }
  }, [args]);

  // One-line summary used in the collapsed header. Tells the user what
  // came back without forcing them to expand — char counts for text,
  // item counts for arrays, "edit applied" for orchestrator payloads.
  const summary = useMemo<string | null>(() => {
    if (isRunning) return "running…";
    if (wasStopped) return "stopped";
    if (hasError) return "failed";
    if (!hasResult || result === undefined) return null;
    // Edit-payload JSON → render the action verb only.
    if (
      typeof result === "string" &&
      result.startsWith("{") &&
      result.includes('"__editPayload"')
    ) {
      try {
        const parsed = JSON.parse(result) as { action?: string };
        return parsed.action ?? "edit applied";
      } catch {
        /* fall through to default summary */
      }
    }
    // Bulk database read: rows · tokens · pin state (the header line is
    // the durable trace; plan §4.8).
    if (toolName === "query_database" && typeof result === "string") {
      const h = parseReadHeader(result);
      if (h) {
        const pin =
          pinState === "pinned-run"
            ? h.lifetimeOrigin === "charter"
              ? " · pinned for this run (charter)"
              : " · pinned for this run"
            : pinState === "pinned-chat"
              ? " · pinned"
              : "";
        return `${h.rows} of ${h.total} rows · ${fmtTokens(h.tokens)}${pin}`;
      }
    }
    if (typeof result === "string") {
      const len = result.length;
      return `${len.toLocaleString()} char${len === 1 ? "" : "s"}`;
    }
    if (Array.isArray(result)) {
      return `${result.length} item${result.length === 1 ? "" : "s"}`;
    }
    if (result && typeof result === "object") {
      const keys = Object.keys(result as Record<string, unknown>);
      return `${keys.length} field${keys.length === 1 ? "" : "s"}`;
    }
    return "ok";
  }, [isRunning, wasStopped, hasError, hasResult, result, toolName, pinState]);

  const screenImage = (toolName === "view_screen" || toolName === "view_image") && hasResult ? screenImageOf(result) : null;
  const themeShots = toolName === PREVIEW_SITE_THEME && hasResult ? themeShotsOf(result) : [];

  // Human action phrase — describes what the tool is *doing* (present
  // tense while running, past tense when done) rather than echoing the
  // raw tool identifier.
  const prettyName = useMemo(
    () => {
      if (toolName === "phase_checkpoint") {
        const phase =
          args &&
          typeof args === "object" &&
          typeof (args as { phase?: unknown }).phase === "string"
            ? (args as { phase: string }).phase.trim()
            : "";
        if (phase) return `Phase checkpoint: ${phase}`;
      }
      // Name the note being read (smoke finding: "Read a note" didn't say
      // WHICH note). The read_content result is "Title: <title>\n…".
      if (toolName === "read_content" && typeof result === "string") {
        const m = result.match(/^Title:\s*(.+)$/m);
        if (m?.[1]?.trim()) {
          return `${isRunning ? "Reading" : "Read"} note: ${m[1].trim()}`;
        }
      }
      // Web search: surface how many results/sources came back (integrated
      // app-executed search returns untrustedWebResults).
      if (
        (toolName === "search_web" || toolName === "web_search") &&
        result &&
        typeof result === "object"
      ) {
        const r = result as { untrustedWebResults?: unknown };
        if (Array.isArray(r.untrustedWebResults)) {
          const n = r.untrustedWebResults.length;
          return `Searched the web · ${n} result${n === 1 ? "" : "s"}`;
        }
      }
      // Name the page being fetched by its domain.
      if (
        (toolName === "read_page" || toolName === "read_url") &&
        args &&
        typeof args === "object"
      ) {
        const url = (args as { url?: unknown }).url;
        if (typeof url === "string" && url) {
          try {
            const host = new URL(url).hostname.replace(/^www\./, "");
            return `${isRunning ? "Reading" : "Read"} page: ${host}`;
          } catch {
            /* not a parseable URL — fall through */
          }
        }
      }
      // Agentic Browsing — the single reader and the explicit launcher: express
      // the ACTION taken (headless fetch vs. a background browser tab vs.
      // escalated to a VISIBLE tab) so the chip shows what actually happened,
      // not just the tool name.
      if (toolName === "read_page_headless_or_browser") {
        const host = hostFromToolArgs(args);
        const suffix = host ? `: ${host}` : "";
        if (isRunning) return `Reading page${suffix}`;
        const r =
          result && typeof result === "object"
            ? (result as { via?: string; escalationNote?: string })
            : null;
        if (r?.escalationNote) return `Read page — opened a browser tab${suffix}`;
        if (r?.via === "session-tab") return `Read page in a browser tab${suffix}`;
        return `Read page (headless)${suffix}`;
      }
      if (toolName === "open_tab_and_read") {
        const host = hostFromToolArgs(args);
        const suffix = host ? `: ${host}` : "";
        return `${isRunning ? "Opening" : "Opened"} a browser tab${suffix}`;
      }
      // R1 — read the CURRENT tab (no new tab). Host comes from the result (the
      // tool takes no url arg), making the "no new tab" behavior visible.
      if (toolName === "read_current_page") {
        let host = "";
        try {
          const r = result as { url?: string } | null;
          if (r?.url) host = new URL(r.url).hostname.replace(/^www\./, "");
        } catch {
          // best-effort host label
        }
        const suffix = host ? `: ${host}` : "";
        return `${isRunning ? "Reading" : "Read"} the page you're on${suffix}`;
      }
      // read_image_text — local OCR. The chip says what came back, so "no text"
      // and a failure read differently from a successful read.
      if (toolName === "read_image_text") {
        if (isRunning) return "Reading text in an image";
        const r = result as { ok?: boolean; untrustedImageText?: string } | null;
        if (r?.ok === false) return "Couldn't read the image";
        const chars = r?.untrustedImageText?.length ?? 0;
        return chars > 0 ? `Read text in an image (${chars.toLocaleString("en-US")} characters)` : "No text found in the image";
      }
      // view_image (D14): name the image looked at.
      if (toolName === "view_image") {
        if (isRunning) return "Looking at an image";
        const r = result as { ok?: boolean; title?: string } | null;
        if (!r || r.ok === false) return `Couldn't look at the image${r?.title ? `: ${r.title}` : ""}`;
        return `Looked at image${r.title ? `: ${r.title}` : ""}`;
      }
      // view_screen (AI-VIEW-SCREEN-PLAN D10): say WHAT was looked at.
      if (toolName === "view_screen") {
        if (isRunning) return "Looking at the screen";
        const r = result as { ok?: boolean; via?: string; area?: string; url?: string; title?: string } | null;
        if (!r || r.ok === false) return "Couldn't capture the screen";
        if (r.via === "active-tab") {
          let host = "";
          try {
            if (r.url) host = new URL(r.url).hostname.replace(/^www\./, "");
          } catch {
            // best-effort host label
          }
          return `Looked at the page${host ? `: ${host}` : ""}`;
        }
        if (r.area === "window") return "Looked at the app window";
        if (r.area === "all-panes") return "Looked at all open panes";
        if (r.area === "left-sidebar") return "Looked at the file tree";
        if (r.area === "right-sidebar") return "Looked at the right sidebar";
        return `Looked at the app${r.title ? `: ${r.title}` : ""}`;
      }
      if (toolName === "co_browse_open") {
        const host = hostFromToolArgs(args);
        const suffix = host ? `: ${host}` : "";
        return `${isRunning ? "Opening" : "Opened"} a co-browse tab${suffix}`;
      }
      if (toolName === "co_browse_act") {
        const action =
          args && typeof args === "object"
            ? (args as { action?: string }).action
            : undefined;
        return `Co-browsing${action ? ` (${action})` : ""}`;
      }
      // Per-item iteration (spec): human labels for the loop's bookkeeping so the
      // run reads as a checklist advancing, not raw tool names.
      if (toolName === "list_tabs") {
        const n = (result as { count?: number } | null)?.count;
        return isRunning
          ? "Looking through your open tabs"
          : `Looked through your open tabs${typeof n === "number" ? ` (${n} matched)` : ""}`;
      }
      if (toolName === "propose_item_iteration") {
        return "Proposed a per-item run";
      }
      if (toolName === "record_item_result") {
        const label =
          args && typeof args === "object"
            ? (args as { itemLabel?: string; itemKey?: string }).itemLabel ??
              (args as { itemKey?: string }).itemKey
            : undefined;
        return `Recorded item${label ? `: ${label}` : ""}`;
      }
      if (toolName === "record_batch_checkpoint") {
        const n =
          args && typeof args === "object"
            ? (args as { batchNumber?: number }).batchNumber
            : undefined;
        return `Batch checkpoint${typeof n === "number" ? ` ${n}` : ""} recorded`;
      }
      if (toolName === "record_iteration_findings") {
        return "Closed the run (reconciliation recorded)";
      }
      // A stopped card names the action that was in progress rather than
      // claiming the tool completed successfully.
      return toolActionLabel(toolName, isRunning || wasStopped);
    },
    [toolName, isRunning, wasStopped, args, result],
  );

  // True when this tool result is an edit payload (apply_diff, replace_document, insert_image).
  const isEditPayload = useMemo(
    () =>
      hasResult &&
      typeof result === "string" &&
      result.startsWith("{") &&
      result.includes('"__editPayload"'),
    [hasResult, result],
  );

  const handleRevert = useCallback(() => {
    if (!toolCallId) return;
    onRevertEdit?.(toolCallId);
    setReverted(true);
  }, [toolCallId, onRevertEdit]);

  const handleCopy = useCallback(async () => {
    if (!resultString) return;
    try {
      await navigator.clipboard.writeText(resultString);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard may be blocked in iframe contexts — silent */
    }
  }, [resultString]);

  return (
    <div className="rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.03] text-xs overflow-hidden">
      <button
        type="button"
        onClick={() => hasDetails && setExpanded((v) => !v)}
        disabled={!hasDetails}
        className={cn(
          "flex w-full items-center gap-2 px-3 py-1.5 text-left",
          hasDetails && "hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors cursor-pointer",
          !hasDetails && "cursor-default",
        )}
        title={
          hasDetails
            ? `${approxResultTokens ? `result ≈${approxResultTokens.toLocaleString()} tokens in context · ` : ""}${approxArgsTokens ? `call ≈${approxArgsTokens.toLocaleString()} tokens generated · ` : ""}(±20% est.) ${expanded ? "Hide details" : "Show details"}`
            : undefined
        }
      >
        {isRunning ? (
          <Loader2 className="h-3 w-3 shrink-0 animate-spin text-amber-400" />
        ) : wasStopped ? (
          <CircleStop className="h-3 w-3 shrink-0 text-gray-500 dark:text-gray-400" />
        ) : hasError ? (
          <ShieldAlert className="h-3 w-3 shrink-0 text-red-500/80" />
        ) : (
          <Wrench className="h-3 w-3 shrink-0 text-emerald-400/80" />
        )}
        <span className="font-medium text-gray-700 dark:text-gray-300 truncate">
          {prettyName}
        </span>
        {summary && (
          <span
            className={cn(
              "ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-mono",
              isRunning
                ? "bg-amber-500/10 text-amber-400/80"
                : wasStopped
                  ? "bg-black/[0.04] dark:bg-white/[0.06] text-gray-500 dark:text-gray-400"
                  : hasError
                    ? "bg-red-500/10 text-red-500/80"
                    : "bg-black/[0.04] dark:bg-white/[0.06] text-gray-500 dark:text-gray-400",
            )}
          >
            {summary}
          </span>
        )}
        {hasDetails && (
          <ChevronRight
            className={cn(
              "h-3 w-3 shrink-0 text-gray-500 transition-transform",
              expanded && "rotate-90",
              !summary && "ml-auto",
            )}
          />
        )}
      </button>
      {themeShots.length > 0 && (
        // The draft's screenshots, as the model saw them.
        <div className="flex gap-1.5 overflow-x-auto px-3 pb-2">
          {themeShots.map((shot) => (
            <a key={shot.url} href={shot.url} target="_blank" rel="noopener noreferrer" className="shrink-0" title={shot.label}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a signed storage URL */}
              <img src={shot.url} alt={shot.label} className="h-24 rounded-md border border-black/10 dark:border-white/10" />
            </a>
          ))}
        </div>
      )}
      {screenImage && (
        // What the model saw — exactly the uploaded image (D10).
        <a
          href={screenImage.url}
          target="_blank"
          rel="noopener noreferrer"
          className="block border-t border-black/[0.06] dark:border-white/[0.06] px-3 py-2"
          title="Open the screenshot the assistant received"
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- presigned storage URL, not a static asset */}
          <img
            src={screenImage.url}
            alt="Screenshot the assistant looked at"
            className="max-h-40 w-auto max-w-full rounded border border-black/10 dark:border-white/10"
            loading="lazy"
          />
        </a>
      )}
      {hasDetails && expanded && resultString && (
        <div className="border-t border-black/[0.06] dark:border-white/[0.06] bg-black/[0.02] dark:bg-black/20">
          <div className="flex items-center justify-between px-3 py-1 text-[10px] uppercase tracking-wider text-gray-500 dark:text-gray-500">
            <span>{hasError ? (wasStopped ? "Stopped" : "Error") : "Result"}</span>
            <span className="inline-flex items-center gap-1">
            {onRemoveFromContext && hasResult && (
              <button
                type="button"
                onClick={onRemoveFromContext}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 normal-case tracking-normal hover:bg-amber-500/10 hover:text-amber-700 dark:hover:text-amber-300 transition-colors"
                title="Stop carrying this result on the next request (the transcript keeps it)"
              >
                <EyeOff className="h-3 w-3" /> remove from context
              </button>
            )}
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors"
              title="Copy result"
            >
              {copied ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
            </span>
          </div>
          <pre className="max-h-60 overflow-auto px-3 pb-2 text-[11px] font-mono leading-relaxed text-gray-600 dark:text-gray-300 whitespace-pre-wrap break-words">
            {resultString}
          </pre>
        </div>
      )}
      {isEditPayload && (
        <div className="border-t border-black/[0.06] dark:border-white/[0.06] flex items-center gap-2 px-3 py-1.5">
          {!reverted ? (
            <button
              type="button"
              onClick={handleRevert}
              disabled={!isRevertable}
              className={cn(
                "inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] transition-colors",
                isRevertable
                  ? "text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                  : "text-gray-400 dark:text-gray-600 cursor-default",
              )}
              title={isRevertable ? "Restore document to its state before this edit" : "Applying edit…"}
            >
              <RotateCcw className="h-3 w-3 shrink-0" />
              Undo
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
              <Check className="h-3 w-3 shrink-0" />
              Reverted
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Friendly action phrasing per tool — `[runningLabel, doneLabel]`. Reads
 * as "what the assistant is doing" instead of the code identifier. Tools
 * without an entry fall back to a humanized name.
 */
const TOOL_ACTION_LABELS: Record<string, [running: string, done: string]> = {
  read_first_chunk: ["Reading the document", "Read the document"],
  read_next_chunk: ["Reading further", "Read further"],
  read_previous_chunk: ["Reading the earlier section", "Read the earlier section"],
  apply_diff: ["Editing the document", "Edited the document"],
  list_document_outline: ["Listing the document's blocks", "Listed the document's blocks"],
  append_to_document: ["Adding to the document", "Added to the document"],
  replace_document: ["Rewriting the document", "Rewrote the document"],
  insert_image: ["Inserting an image", "Inserted an image"],
  plan: ["Planning the approach", "Planned the approach"],
  ask_user: ["Asking you a question", "Asked a question"],
  finish_with_summary: ["Wrapping up", "Wrapped up"],
  search_content: ["Searching your garden", "Searched your garden"],
  // Retired 2026-09-10 (renamed to search_content); kept so transcripts
  // recorded before the rename still render a verb instead of a raw id.
  searchNotes: ["Searching your notes", "Searched your notes"],
  read_content: ["Reading", "Read"],
  summon: ["Loading tools", "Loaded tools"],
  create_note: ["Creating a note", "Created a note"],
  update_note: ["Updating a note", "Updated a note"],
  rename_note: ["Renaming", "Renamed"],
  generate_image: ["Generating an image", "Generated an image"],
};

function toolActionLabel(toolName: string, isRunning: boolean): string {
  const entry = TOOL_ACTION_LABELS[toolName];
  if (entry) return isRunning ? entry[0] : entry[1];
  // Fallback: humanize snake_case / kebab-case → "Sentence case".
  const cleaned = toolName.replace(/[_-]+/g, " ").trim();
  if (!cleaned) return toolName;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
}

// ─── Generated Image Card ─────────────────────────────────────

/**
 * Renders an AI-generated image with insert + drag actions.
 *
 * - "Insert into document" dispatches a CustomEvent that the
 *   MarkdownEditor listens for and inserts at cursor position.
 * - Draggable via HTML5 drag with image URL in dataTransfer,
 *   compatible with TipTap's image drop handler.
 */
/**
 * Clickable receipt for every ContentNode write performed by an AI tool.
 * The second line names the effective tree container after persistence, so
 * referenced outputs and folder-targeted outputs are distinguishable.
 */
/** Title separators after which sibling titles tend to diverge. */
const TITLE_SEPARATORS = [" — ", " – ", ": ", " - ", " · "];

/**
 * Chip labels for a group of receipts in ONE message. When every title shares
 * a prefix that ends at a separator, the chip shows the distinguishing TAIL
 * with a leading ellipsis; otherwise the full title.
 *
 * Owner report 2026-09-25: a run created "SeatGeek Technical Architect —
 * Positioning…", "… — Tailored Resume Draft" and "… — Employer Research
 * Update"; the 220px chip truncated all three at the shared prefix, so one
 * item's three artifacts read as the same file three times. The full title
 * stays in the tooltip.
 */
export function siblingReceiptLabels(titles: string[]): string[] {
  if (titles.length < 2) return titles;
  const first = titles[0];
  let common = 0;
  while (common < first.length && titles.every((t) => t[common] === first[common])) common += 1;
  const shared = first.slice(0, common);
  // Cut back to the last separator inside the shared prefix; no separator →
  // the titles only happen to start alike, and the full title is clearer.
  let cut = -1;
  for (const sep of TITLE_SEPARATORS) {
    const at = shared.lastIndexOf(sep);
    if (at > 0) cut = Math.max(cut, at + sep.length);
  }
  if (cut <= 0) return titles;
  return titles.map((t) => {
    const tail = t.slice(cut).trim();
    return tail ? `…${tail}` : t;
  });
}

function ContentWriteReceiptCard({
  receipt,
  label,
  midRunPaneOpen = false,
}: {
  receipt: ContentWriteReceipt;
  /** Sibling-aware chip text (siblingReceiptLabels); the tooltip keeps the full title. */
  label?: string;
  midRunPaneOpen?: boolean;
}) {
  const selectedContentId = useContentStore((s) => s.selectedContentId);
  const isSelfNotes =
    selectedContentId === receipt.contentId && receipt.noun === "notes";
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);

  const handleClick = useCallback(() => {
    if (isSelfNotes) {
      useNotesPanelStore.getState().setExpanded(true);
      setTimeout(() => {
        document
          .getElementById("notes-panel-anchor")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 0);
      return;
    }
    if (midRunPaneOpen) {
      openArtifactInSplitPane({
        contentId: receipt.contentId,
        title: receipt.title,
        contentType: receipt.contentType,
      });
      return;
    }
    useContentStore.getState().setSelectedContentId(receipt.contentId);
  }, [
    isSelfNotes,
    midRunPaneOpen,
    receipt.contentId,
    receipt.contentType,
    receipt.title,
  ]);

  const operation =
    receipt.operation.charAt(0).toUpperCase() + receipt.operation.slice(1);
  const location =
    receipt.location.kind === "reference"
      ? `under ${receipt.location.title}`
      : receipt.location.kind === "folder"
        ? `in ${receipt.location.title}`
        : `in ${receipt.location.title}`;
  const tooltipText = `${operation} ${receipt.noun} "${receipt.title}" ${location}. Click to ${midRunPaneOpen ? "open in a split pane" : "open"}; right-click for options.`;
  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        onContextMenu={(event) => {
          event.preventDefault();
          setMenuPos({ x: event.clientX, y: event.clientY });
        }}
        className="group inline-flex max-w-[220px] items-center gap-1.5 rounded-md border border-emerald-500/25 bg-emerald-500/[0.07] px-2 py-1 text-left text-xs transition-colors hover:border-emerald-500/45 hover:bg-emerald-500/[0.11]"
        title={tooltipText}
      >
        <ItemIcon
          id={receipt.contentId}
          contentType={receipt.contentType}
          fileName={receipt.title}
          size="h-3.5 w-3.5 shrink-0"
        />
        {/* Compact single-line chip (smoke finding: the old two-line cards
            ate the panel). The operation + location moved to the tooltip;
            the icon + green tone already signal "AI wrote this". */}
        <span className="truncate font-medium text-gray-800 group-hover:text-emerald-800 dark:text-gray-100 dark:group-hover:text-emerald-300">
          {label ?? receipt.title}
        </span>
      </button>
      {menuPos && (
        <ArtifactContextMenu
          position={menuPos}
          artifact={{
            contentId: receipt.contentId,
            title: receipt.title,
            contentType: receipt.contentType,
          }}
          onClose={() => setMenuPos(null)}
        />
      )}
    </>
  );
}

/**
 * Inline card rendered when create_note / update_note tool returns. Replaces
 * the raw "Created note (id: …)" string with a clickable affordance that
 * opens the note in the main panel. Compact so it doesn't dominate the
 * assistant turn — Bug C target.
 */
function NotePayloadCard({
  payload,
  midRunPaneOpen = false,
}: {
  payload: NotePayload;
  midRunPaneOpen?: boolean;
}) {
  // Self-edit detection: the AI updated this very chat's own sidecar
  // notes (same contentId as the open content). In that case clicking
  // "open" doesn't make sense — you're already here — so instead we
  // expand + scroll to the Notes editor panel below the chat. For
  // non-self payloads (a different note got created or updated), the
  // click navigates to that content as before.
  const selectedContentId = useContentStore((s) => s.selectedContentId);
  // Self-edit only applies to the chat's own sidecar NOTES. A workflow
  // payload matching the open content means the AI updated the workflow
  // the user is looking at — that's not a notes-panel affair (S6).
  const isSelfEdit =
    selectedContentId === payload.contentId && (payload.noun ?? "note") === "note";
  // Right-click menu anchor (R1) — null when closed.
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);

  const noun = payload.noun ?? "note";
  const artifactContentType = noun === "workflow" ? "workflow" : "note";

  const handleClick = useCallback(() => {
    if (isSelfEdit) {
      useNotesPanelStore.getState().setExpanded(true);
      // Defer scroll until React has had a chance to render the
      // newly-expanded panel.
      setTimeout(() => {
        document
          .getElementById("notes-panel-anchor")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 0);
      return;
    }
    // Mid-run review (v3.1 R1): while the run is active, the artifact
    // opens BESIDE the conversation, never over it.
    if (midRunPaneOpen) {
      openArtifactInSplitPane({
        contentId: payload.contentId,
        title: payload.title,
        contentType: artifactContentType,
      });
      return;
    }
    useContentStore.getState().setSelectedContentId(payload.contentId);
  }, [
    isSelfEdit,
    midRunPaneOpen,
    payload.contentId,
    payload.title,
    artifactContentType,
  ]);

  const verb = payload.kind === "updated" ? "Updated" : "Created";
  const wordCount =
    typeof payload.wordCount === "number" && payload.wordCount > 0
      ? ` · ${payload.wordCount.toLocaleString()} word${payload.wordCount === 1 ? "" : "s"}`
      : "";
  const subline = isSelfEdit
    ? `${verb} this chat's notes${wordCount} · click to view`
    : `${verb} ${noun}${wordCount} · click to ${midRunPaneOpen ? "open in split pane" : "open"}`;
  // Which path the write took, in plain words. Without this the only symptom of a
  // write that landed in NotePayload but not the live document is "the editor looks
  // unchanged", which is indistinguishable from the tool not having run — the exact
  // ambiguity that made the 2026-08-12 seam expensive to diagnose.
  const routeNote =
    payload.route === "collaboration"
      ? "\nApplied through the live document."
      : payload.route === "payload-fallback"
        ? "\n⚠ Written to storage only (live collaboration is not configured here) — an open editor may still show the old text until reloaded."
        : payload.route === "payload"
          ? "\nWritten to storage (this document has no collaborative copy)."
          : "";
  const tooltipText = isSelfEdit
    ? `View the updated notes for this chat${routeNote}`
    : `Open "${payload.title}"${midRunPaneOpen ? " in a split pane" : ""} — right-click for options${routeNote}`;

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuPos({ x: e.clientX, y: e.clientY });
        }}
        className="group inline-flex max-w-full items-center gap-2 rounded-lg border border-black/10 bg-black/[0.03] px-3 py-2 text-left text-sm transition-colors hover:border-blue-400/40 hover:bg-blue-500/5 dark:border-white/10 dark:bg-white/5 dark:hover:bg-white/10"
        title={tooltipText}
      >
        <FileText className="h-4 w-4 shrink-0 text-blue-500 dark:text-blue-400" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-medium text-gray-900 group-hover:text-blue-700 dark:text-gray-100 dark:group-hover:text-blue-300">
            {payload.title}
          </span>
          <span className="text-[11px] text-gray-500 dark:text-gray-400">
            {subline}
          </span>
        </span>
      </button>
      {menuPos && (
        <ArtifactContextMenu
          position={menuPos}
          artifact={{
            contentId: payload.contentId,
            title: payload.title,
            contentType: artifactContentType,
          }}
          onClose={() => setMenuPos(null)}
        />
      )}
    </>
  );
}

function GeneratedImageCard({ payload }: { payload: ImagePayload }) {
  const [inserted, setInserted] = useState(false);
  const selectedContentType = useContentStore((s) => s.selectedContentType);
  const canInsert = selectedContentType === "note";
  // "Add to…" flyout — inject this image into ANY content's note.
  const [injectAnchor, setInjectAnchor] = useState<{ x: number; y: number } | null>(null);
  const imageMedia: InjectMedia = {
    kind: "image",
    url: payload.url,
    contentId: payload.contentId,
    alt: payload.revisedPrompt || payload.prompt,
    filename: payload.fileName,
  };

  const handleInsertIntoDocument = useCallback(() => {
    // Dispatch CustomEvent for the editor to handle
    window.dispatchEvent(
      new CustomEvent("insert-ai-image", {
        detail: {
          src: payload.url,
          alt: payload.revisedPrompt || payload.prompt,
          contentId: payload.contentId,
          source: "ai-generated",
        },
      })
    );
    setInserted(true);
    setTimeout(() => setInserted(false), 3000);
  }, [payload]);

  const handleDragStart = useCallback(
    (e: React.DragEvent) => {
      // Set image URL for TipTap drop handler
      e.dataTransfer.setData("text/uri-list", payload.url);
      e.dataTransfer.setData("text/plain", payload.url);
      // Also pass structured data for richer handling
      e.dataTransfer.setData(
        "application/x-dg-ai-image",
        JSON.stringify({
          src: payload.url,
          alt: payload.revisedPrompt || payload.prompt,
          contentId: payload.contentId,
          source: "ai-generated",
        })
      );
      e.dataTransfer.effectAllowed = "copy";
    },
    [payload]
  );

  return (
    <div className="rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/5 overflow-hidden max-w-sm">
      {/* Image */}
      <div
        className="relative group cursor-grab active:cursor-grabbing"
        draggable
        onDragStart={handleDragStart}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={payload.url}
          alt={payload.revisedPrompt || payload.prompt}
          className="w-full h-auto"
          loading="lazy"
        />
        {/* Drag handle overlay — always visible for discoverability */}
        <div className="absolute top-2 right-2">
          <div className="rounded bg-black/60 p-1" title="Drag to editor">
            <GripVertical className="h-4 w-4 text-white/70" />
          </div>
        </div>
        {/* AI badge */}
        <div className="absolute top-2 left-2">
          <span className="rounded bg-indigo-500/80 px-1.5 py-0.5 text-[10px] font-medium text-white">
            AI
          </span>
        </div>
      </div>

      {/* Info + Actions */}
      <div className="px-3 py-2 space-y-2">
        {/* Prompt summary */}
        <p className="text-xs text-gray-600 dark:text-gray-400 line-clamp-2">
          {payload.revisedPrompt || payload.prompt}
        </p>

        {/* Provider badge */}
        <div className="flex items-center gap-2 text-[10px] text-gray-500 dark:text-gray-400">
          <span className="rounded bg-black/[0.03] dark:bg-white/5 px-1.5 py-0.5">
            {payload.providerId}/{payload.modelId}
          </span>
          {payload.width > 0 && payload.height > 0 && (
            <span>{payload.width}×{payload.height}</span>
          )}
        </div>

        {/* Actions */}
        <button
          type="button"
          onClick={handleInsertIntoDocument}
          disabled={inserted || !canInsert}
          title={canInsert ? "Insert at cursor position" : "Open a note to insert images"}
          className={cn(
            "flex items-center gap-1.5 w-full justify-center rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            inserted
              ? "bg-green-500/20 text-green-300 border border-green-500/20"
              : canInsert
                ? "bg-blue-500/15 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 border border-blue-500/20 hover:bg-blue-500/25 dark:hover:bg-blue-500/30"
                : "bg-black/[0.03] dark:bg-white/5 text-gray-500 dark:text-gray-400 border border-white/5 cursor-not-allowed"
          )}
        >
          {inserted ? (
            <>
              <Check className="h-3.5 w-3.5" />
              Inserted
            </>
          ) : (
            <>
              <ImagePlus className="h-3.5 w-3.5" />
              Insert into document
            </>
          )}
        </button>

        {/* Add to… — inject into any content's note */}
        <button
          type="button"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setInjectAnchor({ x: r.left, y: r.bottom });
          }}
          title="Add this image to a note, chat, or any content"
          className="flex items-center gap-1.5 w-full justify-center rounded-lg px-3 py-1.5 text-xs font-medium transition-colors bg-black/[0.03] dark:bg-white/5 text-gray-600 dark:text-gray-300 border border-black/10 dark:border-white/10 hover:bg-black/[0.06] dark:hover:bg-white/10"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          Add to…
        </button>
      </div>
      {injectAnchor && (
        <MediaInjectFlyout
          media={imageMedia}
          anchor={injectAnchor}
          onClose={() => setInjectAnchor(null)}
        />
      )}
    </div>
  );
}

/**
 * Inline player for an AI-generated speech clip (generate_speech tool).
 * Mirrors GeneratedImageCard: native playback + an "Insert into document"
 * action that drops an `audioEmbed` block at the editor cursor.
 */
function GeneratedAudioCard({ payload }: { payload: AudioPayload }) {
  const [inserted, setInserted] = useState(false);
  const selectedContentType = useContentStore((s) => s.selectedContentType);
  // Notes target the full-page editor; chats target their sidecar "Add notes"
  // TipTap doc (the ExpandableEditor), so both can receive the audio block.
  const canInsert =
    selectedContentType === "note" || selectedContentType === "chat";
  // "Add to…" flyout — inject this clip into ANY content's note.
  const [injectAnchor, setInjectAnchor] = useState<{ x: number; y: number } | null>(null);
  const [transcriptCopied, setTranscriptCopied] = useState(false);
  const audioMedia: InjectMedia = {
    kind: "audio",
    url: payload.url,
    contentId: payload.contentId,
    mimeType: payload.mimeType,
    filename: payload.fileName,
    durationSeconds: payload.durationSeconds ?? null,
  };

  const handleInsertIntoDocument = useCallback(() => {
    const dispatch = () =>
      window.dispatchEvent(
        new CustomEvent("insert-ai-audio", {
          detail: {
            src: payload.url,
            filename: payload.fileName,
            mimeType: payload.mimeType,
            durationSeconds: payload.durationSeconds ?? null,
            autoplayOnFlip: false,
          },
        })
      );

    // A chat's note editor (ExpandableEditor → MarkdownEditor) only mounts —
    // and only then registers its insert-ai-audio listener — when the notes
    // panel is expanded. Expand it first, then dispatch once the lazily-loaded
    // editor has had time to mount and subscribe. If already expanded (or a
    // plain note), dispatch immediately.
    if (selectedContentType === "chat") {
      const notesPanel = useNotesPanelStore.getState();
      if (!notesPanel.isExpanded) {
        notesPanel.setExpanded(true);
        setTimeout(dispatch, 400);
      } else {
        dispatch();
      }
    } else {
      dispatch();
    }
    setInserted(true);
    setTimeout(() => setInserted(false), 3000);
  }, [payload, selectedContentType]);

  return (
    <div className="rounded-xl border border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-white/5 overflow-hidden max-w-sm">
      <div className="px-3 py-2 space-y-2">
        {/* Spoken text summary + subtle copy-transcript affordance */}
        <div className="group flex items-start gap-2">
          <Volume2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-500 dark:text-teal-300" />
          <p className="flex-1 text-xs text-gray-600 dark:text-gray-400 line-clamp-2">
            {payload.text}
          </p>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(payload.text);
              setTranscriptCopied(true);
              setTimeout(() => setTranscriptCopied(false), 2000);
            }}
            title="Copy transcript"
            aria-label="Copy transcript"
            className="mt-0.5 shrink-0 rounded p-0.5 text-gray-400 opacity-0 transition-opacity hover:text-gray-600 group-hover:opacity-100 dark:hover:text-gray-200"
          >
            {transcriptCopied ? (
              <Check className="h-3.5 w-3.5 text-green-500" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Native audio player */}
        <audio controls src={payload.url} className="w-full" preload="metadata">
          <track kind="captions" />
        </audio>

        {/* Provider badge */}
        <div className="flex items-center gap-2 text-[10px] text-gray-500 dark:text-gray-400">
          <span className="rounded bg-black/[0.03] dark:bg-white/5 px-1.5 py-0.5">
            {payload.providerId}/{payload.modelId}
          </span>
        </div>

        {/* Insert action */}
        <button
          type="button"
          onClick={handleInsertIntoDocument}
          disabled={inserted || !canInsert}
          title={canInsert ? "Insert into the document's notes" : "Open a note or chat to insert audio"}
          className={cn(
            "flex items-center gap-1.5 w-full justify-center rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            inserted
              ? "bg-green-500/20 text-green-300 border border-green-500/20"
              : canInsert
                ? "bg-blue-500/15 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300 border border-blue-500/20 hover:bg-blue-500/25 dark:hover:bg-blue-500/30"
                : "bg-black/[0.03] dark:bg-white/5 text-gray-500 dark:text-gray-400 border border-white/5 cursor-not-allowed"
          )}
        >
          {inserted ? (
            <>
              <Check className="h-3.5 w-3.5" />
              Inserted
            </>
          ) : (
            <>
              <Volume2 className="h-3.5 w-3.5" />
              Insert into document
            </>
          )}
        </button>

        {/* Add to… — inject into any content's note */}
        <button
          type="button"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setInjectAnchor({ x: r.left, y: r.bottom });
          }}
          title="Add this audio to a note, chat, or any content"
          className="flex items-center gap-1.5 w-full justify-center rounded-lg px-3 py-1.5 text-xs font-medium transition-colors bg-black/[0.03] dark:bg-white/5 text-gray-600 dark:text-gray-300 border border-black/10 dark:border-white/10 hover:bg-black/[0.06] dark:hover:bg-white/10"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          Add to…
        </button>
      </div>
      {injectAnchor && (
        <MediaInjectFlyout
          media={audioMedia}
          anchor={injectAnchor}
          onClose={() => setInjectAnchor(null)}
        />
      )}
    </div>
  );
}

/**
 * Streaming indicator. Variant matches the active provider's preferred
 * pre-response animation:
 *   • cursor   — single pulsing block (ChatGPT-style)
 *   • smooth   — soft fading bar (Claude-style)
 *   • shimmer  — gradient sweep (Gemini-style)
 *   • dots     — classic three-dot pulse (generic fallback)
 */
function StreamingIndicator({
  indicator = "dots",
}: {
  indicator?: "cursor" | "smooth" | "shimmer" | "dots";
}) {
  if (indicator === "cursor") {
    return (
      <div className="inline-flex items-center px-1 py-2">
        <span className="inline-block h-4 w-[2px] bg-gray-200 animate-pulse" />
      </div>
    );
  }
  if (indicator === "smooth") {
    return (
      <div className="inline-flex items-center px-3.5 py-2.5">
        <span className="inline-block h-1 w-12 rounded-full bg-gray-400 animate-pulse" />
      </div>
    );
  }
  if (indicator === "shimmer") {
    return (
      <div className="inline-flex items-center rounded-xl border border-white/10 bg-black/[0.05] dark:bg-white/5 px-3.5 py-2.5 overflow-hidden">
        <span className="relative inline-block h-1 w-16 rounded-full bg-gradient-to-r from-blue-400/30 via-blue-200/60 to-purple-400/30 animate-pulse" />
      </div>
    );
  }
  // dots (default)
  return (
    <div className="inline-flex items-center gap-1.5 rounded-xl bg-black/[0.03] dark:bg-white/5 border border-black/10 dark:border-white/10 px-3.5 py-2.5">
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gray-400" />
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gray-400 [animation-delay:150ms]" />
      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-gray-400 [animation-delay:300ms]" />
    </div>
  );
}

/**
 * Working indicator — the persistent "the model is thinking" cue shown in every
 * gap of a streaming turn (before the first token, and during the long reasoning
 * after a tool result). Counts up elapsed seconds so a slow reasoning model
 * (gpt-5-pro can take minutes) visibly reads as ALIVE rather than frozen — the
 * ticking number is the proof of life a static spinner can't give. The timer is
 * scoped to the current thinking segment (it mounts/unmounts with the gap), which
 * is exactly the "is it still going right now?" signal the user needs.
 */
function WorkingIndicator() {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const id = setInterval(
      () => setElapsed(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => clearInterval(id);
  }, []);
  const mm = Math.floor(elapsed / 60);
  const ss = elapsed % 60;
  // Hold the time back for the first few seconds so quick replies don't flash a
  // pointless "0:01"; once it's clearly a wait, the counter reassures.
  const showTime = elapsed >= 3;
  return (
    // Borderless (owner, 2026-09-04, with the reasoning de-boxing): status
    // is text, boxes are content — the claude.ai/ChatGPT idiom for
    // transient signals.
    <div
      className="inline-flex items-center gap-2 px-1 py-0.5 text-xs text-gray-500 dark:text-gray-400"
      aria-live="polite"
      aria-label={`Working${showTime ? `, ${elapsed} seconds elapsed` : ""}`}
    >
      <BrainCircuit className="h-3.5 w-3.5 animate-pulse" />
      <span>Working</span>
      <span className="inline-flex gap-0.5" aria-hidden>
        <span className="animate-bounce [animation-delay:0ms]">.</span>
        <span className="animate-bounce [animation-delay:150ms]">.</span>
        <span className="animate-bounce [animation-delay:300ms]">.</span>
      </span>
      {showTime && (
        <span className="tabular-nums text-gray-500/70">
          {mm}:{ss.toString().padStart(2, "0")}
        </span>
      )}
    </div>
  );
}

/** Thinking indicator — shown while tools are executing */
function ThinkingIndicator() {
  return (
    <div className="inline-flex items-center gap-2 px-1 py-0.5 text-xs text-indigo-500 dark:text-indigo-300">
      <BrainCircuit className="h-3.5 w-3.5 animate-pulse" />
      <span>Thinking</span>
      <span className="inline-flex gap-0.5">
        <span className="animate-bounce [animation-delay:0ms]">.</span>
        <span className="animate-bounce [animation-delay:150ms]">.</span>
        <span className="animate-bounce [animation-delay:300ms]">.</span>
      </span>
    </div>
  );
}
