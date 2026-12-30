/**
 * User Settings Validation Schemas
 *
 * Zod schemas for validating user settings stored in User.settings JSONB field.
 * All fields are optional to support partial updates.
 */

import { DEFAULT_PALETTE_ID } from "@/lib/design/palettes";
import { THEME_IDS } from "@/lib/domain/publishing/themes/types";
import { z } from "zod";
import { DEFAULT_GARDEN_OPENING_ID, GARDEN_OPENING_IDS } from "@/extensions/garden/openings/choices";
import {
  AI_OPEN_VALUES,
  ARRANGEMENT_VALUES,
  DEFAULT_AI_OPEN,
  DEFAULT_ARRANGEMENT,
  DEFAULT_OPEN_IN,
  DEFAULT_PLACEMENT,
  OPEN_IN_VALUES,
  PLACEMENT_VALUES,
} from "@/lib/domain/content/open-link-preferences";

// UI Settings Schema
const uiSettingsSchema = z
  .object({
    theme: z.enum(["light", "dark", "system"]).optional(),
    /**
     * Which palette (look) is applied: `html[data-palette]`, generated from
     * lib/design/palettes/. Light/dark is `theme`; this is the axis beside it.
     * Any id that is not registered falls back to the default palette, so a
     * palette removed in a later release never strands a saved preference.
     */
    palette: z.string().max(40).optional(),
    fontSize: z.number().min(10).max(24).optional(),
    /**
     * Where content opened from the file tree lands when the workspace is
     * split — `resolveOpenDestinationPane` in `state/content-store.ts`.
     *
     *  fill     — beside your work, filling empty panes before reusing the
     *             opposite one (the default, and the only value anything sets
     *             today)
     *  opposite — always the opposite pane, never the other empties
     *  active   — the pane you are working in, replacing what is there (how
     *             this behaved before the rule existed)
     *
     * The alternatives are deliberately unreachable from the UI for now: the
     * seam exists so the choice is a settings control rather than a rewrite.
     * See BACKLOG "Split Pane Placement".
     *
     * Lives under `ui` deliberately. `saveToBackend` already sends `ui`
     * wholesale and `setUISettings` already patches it, so this needs no new
     * setter and cannot hit the "saves, then silently reverts" trap that a new
     * top-level section does (the fourth registration everyone forgets).
     */
    openDestination: z.enum(["fill", "opposite", "active"]).optional(),
    /**
     * Shortcuts' OWN sorts, by shortcut id (owner, 2026-10-06): how a shortcut
     * shows its folder, never written to the folder itself. A shortcut not
     * listed follows its folder's order. Kept in user settings because
     * neither a shortcut's row nor its payload has a field for it (that would
     * take a migration); shortcuts are only ever their owner's, so per-user
     * is per-shortcut. Same shape as a folder's kept sort (sibling-order.ts
     * `KeptSort`). Under `ui` for the same reason as `openDestination`.
     */
    shortcutSorts: z
      .record(
        z.string(),
        z.object({
          float: z.enum(["folders", "nested"]).optional(),
          name: z.enum(["asc", "desc"]).optional(),
        }),
      )
      .optional(),
    panelLayout: z
      .object({
        leftSidebarWidth: z.number().min(200).max(600).optional(),
        leftSidebarVisible: z.boolean().optional(),
        rightSidebarWidth: z.number().min(200).max(600).optional(),
        rightSidebarVisible: z.boolean().optional(),
        rightSidebarActiveTab: z.string().optional(),
        statusBarVisible: z.boolean().optional(),
      })
      .optional(),
  })
  .optional();

// File Settings Schema
const fileSettingsSchema = z
  .object({
    uploadMode: z.enum(["automatic", "manual"]).optional(),
    officeViewerMode: z
      .enum(["google-docs", "onlyoffice", "microsoft-viewer"])
      .optional(),
    onlyofficeServerUrl: z.string().url().nullable().optional(),
  })
  .optional();

// Search Settings Schema
const searchSettingsSchema = z
  .object({
    caseSensitive: z.boolean().optional(),
    useRegex: z.boolean().optional(),
    defaultFilters: z.array(z.string()).optional(),
  })
  .optional();

// Editor Settings Schema
const editorSettingsSchema = z
  .object({
    autoSave: z.boolean().optional(),
    autoSaveDelay: z.number().min(1000).max(10000).optional(),
    spellCheck: z.boolean().optional(),
    wordWrap: z.boolean().optional(),
    betaBlocks: z.boolean().optional(),
    // Note Window: the last height the user set becomes the default for
    // newly inserted windows (range mirrors the block schema). Unset =
    // the block's built-in default.
    noteWindowDefaultHeight: z.number().int().min(160).max(1200).optional(),
    // Text recognition (OCR) languages beyond English, as Tesseract codes
    // ("spa", "fra", …). Shape only; lib/features/ocr/languages.ts decides
    // what is valid (unknown codes are ignored, English is always on).
    ocrLanguages: z.array(z.string().max(8)).max(16).optional(),
  })
  .optional();

// File Tree Settings Schema (Phase 2)
const fileTreeSettingsSchema = z
  .object({
    defaultFolderViewMode: z
      .enum(["list", "gallery", "kanban", "dashboard", "canvas"])
      .optional(),
    defaultFolderSortMode: z.enum(["asc", "desc", "manual"]).optional(),
    showFileExtensions: z.boolean().optional(),
    compactMode: z.boolean().optional(),
  })
  .optional();

// External Link Settings Schema (Phase 2)
const externalSettingsSchema = z
  .object({
    previewsEnabled: z.boolean().optional(), // Enable Open Graph previews
    allowAllDomains: z.boolean().optional(), // Allow all domains (bypass allowlist)
    allowlistedHosts: z.array(z.string()).optional(), // Hostnames allowed for preview fetching
    allowHttp: z.boolean().optional(), // Allow HTTP URLs (default: HTTPS-only)
    bookmarkMetadata: z
      .object({
        resourceTypes: z.array(z.string().min(1).max(120)).optional(),
        resourceRelationships: z.array(z.string().min(1).max(120)).optional(),
        userIntents: z.array(z.string().min(1).max(120)).optional(),
      })
      .optional(),
  })
  .optional();

// AI Settings Schema (Epoch 7: AI Integration)
const aiSettingsSchema = z
  .object({
    // Master switch
    enabled: z.boolean().optional(),
    // Provider & model selection
    providerId: z
      .enum(["anthropic", "openai", "google", "xai", "mistral", "groq", "deepseek"])
      .optional(),
    modelId: z.string().optional(),
    // Generation parameters
    temperature: z.number().min(0).max(2).optional(),
    // null = no user ceiling — the chat route sends the executed model's
    // documented maximum from the provider catalog instead. A number is an
    // explicit per-response output cap.
    maxTokens: z.number().min(1).max(200_000).nullable().optional(),
    // Database reads larger than this (estimated tokens) pause for the
    // user's approval; the card shows the estimate (AI-BULK-ROW-READING-PLAN D3).
    bulkReadTokenThreshold: z.number().min(1_000).max(100_000).optional(),
    streamingEnabled: z.boolean().optional(),
    // Subtle typewriter reveal of streaming responses. Default on.
    typingEffect: z.boolean().optional(),
    // Conversation behavior
    conversationHistory: z.boolean().optional(),
    // Usage tracking
    monthlyTokenQuota: z.number().optional(),
    tokensUsedThisMonth: z.number().optional(),
    // Feature toggles
    autoSuggest: z.boolean().optional(),
    privacyMode: z.enum(["full", "minimal", "none"]).optional(),
    // Per-tool config — replaces the older toolChoice + enabledTools.
    // `{ [toolId]: { enabled?, routeOverride? } }`. Tools that themselves
    // call a remote AI (e.g. generate_image) honor routeOverride at
    // execution time; deterministic tools ignore it.
    toolConfig: z
      .record(
        z.string(),
        z
          .object({
            enabled: z.boolean().optional(),
            // Run without an approval card (create_docx, create_note, the
            // final phase_checkpoint — tools/approval-policy.ts). Absent = ask.
            autoApprove: z.boolean().optional(),
            routeOverride: z
              .object({
                presetId: z.string(),
                modelId: z.string(),
              })
              .optional(),
          })
          .optional(),
      )
      .optional(),
    // AI content highlighting (Sprint 40)
    showAiHighlight: z.boolean().optional(),
    // Reasoning surface (Session 6) — show "thinking" blocks when the
    // active provider emits them (Anthropic extended thinking, OpenAI
    // o-series, Google thinking-*). Default on.
    showReasoning: z.boolean().optional(),
    // Suggested follow-ups (Session 7) — fire a small structured-output
    // call after each assistant reply and render 2-3 next-prompt chips.
    // The chosen model lives in Feature Routing under "follow-ups".
    showFollowUps: z.boolean().optional(),
    // Resumable streams (AI 3.3) — a reload or second tab re-attaches to
    // the in-flight response via a Redis-buffered replay. Off ⇒ zero
    // Redis traffic; reload shows the finished message instead (the
    // pre-3.3 behavior). Default on; inert without REDIS_URL.
    resumableStreams: z.boolean().optional(),
    // Optional free-form guidance appended to the follow-up generator's
    // system prompt. Lets users steer suggestions toward their domain
    // (e.g. "Focus on next experiments / pitfalls to watch for / cite
    // sources"). Capped at 600 chars to keep the prompt manageable.
    followUpsPrompt: z.string().max(600).optional(),
    // Folder Assistant (file-tree right-click → Move → Folder assistant).
    // NOT a chat tool — a standalone one-shot agent. `recent` is a small
    // ring buffer of past requests/outcomes used as working memory and to
    // avoid repeating recently-rejected placements.
    folderAssistant: z
      .object({
        enabled: z.boolean().optional(),
        recent: z
          .array(
            z.object({
              prompt: z.string(),
              status: z.enum(["success", "failed"]),
              targetFolderId: z.string().optional(),
              targetPath: z.string().optional(),
              at: z.number(),
            }),
          )
          .max(20)
          .optional(),
      })
      .optional(),
    // Scribe (SCRIBE-PLAN P2): the cross-session ledger of intent → target.
    // Server-written on every landing / decline / delegation, read into the
    // Scribe prompt, and consulted by the directness rule (P3). Same shape
    // of memory as folderAssistant.recent — a later `declined` for the same
    // (intent, target) overrides an earlier `landed`.
    scribe: z
      .object({
        ledger: z
          .array(
            z.object({
              intent: z.string().max(280),
              targetId: z.string(),
              targetTitle: z.string().max(255),
              targetType: z.enum(["data", "note", "folder"]),
              status: z.enum(["landed", "declined", "delegated"]),
              at: z.number(),
              sessionId: z.string().optional(),
            }),
          )
          .max(64)
          .optional(),
        // The user's rung assignments (SCRIBE-PLAN P6, owner 2026-11-07):
        // full namespaced gateway ids per rung, in display order (first =
        // that rung's default), plus an exclusion list. A model named here
        // leaves the automatic catalog bucketing; unnamed models still
        // classify automatically. Edited at Settings → AI → Scribe models.
        // The person's one yes to adding, editing, moving and renaming without
        // a card (lib/domain/ai/scribe/tool-risk.ts). Unset = not asked yet.
        allowChanges: z.boolean().optional(),
        rungModels: z
          .object({
            quick: z.array(z.string().max(160)).max(24).optional(),
            standard: z.array(z.string().max(160)).max(24).optional(),
            deep: z.array(z.string().max(160)).max(24).optional(),
            excluded: z.array(z.string().max(160)).max(64).optional(),
          })
          .optional(),
      })
      .optional(),
  })
  .optional();

// Export & Backup Settings Schema
const exportBackupSettingsSchema = z
  .object({
    defaultFormat: z
      .enum(["markdown", "html", "pdf", "docx", "json", "txt"])
      .optional(),
    markdown: z
      .object({
        includeMetadata: z.boolean().optional(),
        includeFrontmatter: z.boolean().optional(),
        preserveSemantics: z.boolean().optional(),
        wikiLinkStyle: z.enum(["[[]]", "[]()"]).optional(),
        codeBlockLanguagePrefix: z.boolean().optional(),
      })
      .optional(),
    html: z
      .object({
        standalone: z.boolean().optional(),
        includeCSS: z.boolean().optional(),
        theme: z.enum(["light", "dark", "auto"]).optional(),
        syntaxHighlight: z.boolean().optional(),
      })
      .optional(),
    pdf: z
      .object({
        pageSize: z.enum(["A4", "Letter", "Legal"]).optional(),
        margins: z
          .object({
            top: z.number().optional(),
            right: z.number().optional(),
            bottom: z.number().optional(),
            left: z.number().optional(),
          })
          .optional(),
        headerFooter: z.boolean().optional(),
        includeTableOfContents: z.boolean().optional(),
        colorScheme: z.enum(["color", "grayscale"]).optional(),
      })
      .optional(),
    autoBackup: z
      .object({
        enabled: z.boolean().optional(),
        frequency: z
          .enum(["daily", "weekly", "monthly", "manual"])
          .optional(),
        formats: z
          .array(z.enum(["markdown", "html", "pdf", "docx", "json", "txt"]))
          .optional(),
        storageProvider: z.enum(["r2", "s3", "vercel", "local"]).optional(),
        includeDeleted: z.boolean().optional(),
        maxBackups: z.number().min(1).max(100).optional(),
        lastBackupAt: z.string().nullable().optional(),
      })
      .optional(),
    bulkExport: z
      .object({
        batchSize: z.number().min(10).max(500).optional(),
        compressionFormat: z.enum(["zip", "tar.gz", "none"]).optional(),
        includeStructure: z.boolean().optional(),
        fileNaming: z.enum(["slug", "title", "id"]).optional(),
      })
      .optional(),
  })
  .optional();

// Calendar Settings Schema (Epoch 11: Calendar Integration)
const calendarSettingsSchema = z
  .object({
    defaultView: z
      .enum(["dayGridMonth", "timeGridWeek", "timeGridDay", "listWeek"])
      .optional(),
    defaultEventDurationMinutes: z.number().min(5).max(480).optional(),
    showWeekends: z.boolean().optional(),
    showDeclinedEvents: z.boolean().optional(),
    firstDayOfWeek: z.number().min(0).max(6).optional(),
  })
  .optional();

const periodicNoteKindSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  folderId: z.string().uuid().nullable().optional(),
  filenameFormat: z.string().min(1).max(120).optional(),
  templateId: z.string().uuid().nullable().optional(),
  autoCreateOnOpen: z.boolean().optional(),
  nightOwlHour: z.number().int().min(0).max(4).optional(),
});

const periodicNotesSettingsSchema = z
  .object({
    daily: periodicNoteKindSettingsSchema.optional(),
    weekly: periodicNoteKindSettingsSchema.optional(),
    monthly: periodicNoteKindSettingsSchema.optional(),
    quarterly: periodicNoteKindSettingsSchema.optional(),
    yearly: periodicNoteKindSettingsSchema.optional(),
  })
  .optional();

const flashcardsSettingsSchema = z
  .object({
    lastUsedCategory: z.string().min(1).max(120).optional(),
    lastUsedSubcategory: z.string().max(120).optional(),
    // Sprint: path-based builder. Full skill/subskill/subskill path of the
    // last deck a card was added to, so the path input can prefill the
    // whole hierarchy (the 2-level category/subcategory pair can't).
    lastUsedDeckPath: z.string().max(600).optional(),
    // Database→deck links (server-managed, no UI fieldset): the
    // column→deck mappings behind "Create Flashcard Deck" on a database.
    // Each link lets the review queue and the database viewer reconcile
    // the deck against the table's current rows on open. Shape must stay
    // structurally identical to DataDeckLink in
    // lib/domain/flashcards/from-data.ts.
    dataDeckLinks: z
      .array(
        z.object({
          tableId: z.string().min(1).max(64),
          deckId: z.string().min(1).max(64),
          deckPath: z.string().max(600),
          frontColumnId: z.string().min(1).max(64),
          backColumnId: z.string().min(1).max(64),
          tableMode: z.enum(["inline", "external", "query"]),
          lastSyncedAt: z.string().max(64).optional(),
        }),
      )
      .max(100)
      .optional(),
    defaultFrontLabel: z.string().min(1).max(80).optional(),
    defaultBackLabel: z.string().min(1).max(80).optional(),
    defaultReviewMode: z
      .enum(["front_to_back", "back_to_front", "random"])
      .optional(),
    // Sprint 8: persisted defaults for the highlight-to-flashcard workflow.
    // - lastUsedSelectionDeckId: pre-selects the deck picker so the user
    //   only confirms (and can use Enter for the silent Quick-Fire path).
    // - quickFireEnabled: gates the Enter-at-idle shortcut.
    lastUsedSelectionDeckId: z.string().min(1).max(64).optional(),
    quickFireEnabled: z.boolean().optional(),
    // When true (default), the AI is told to attach a spoken pronunciation to
    // non-English vocabulary cards by default (still opt-in to generate — the
    // proposal gate gates the actual TTS spend). Set false to only add audio on
    // explicit request.
    autoPronounce: z.boolean().optional(),
    // When true (default), accepting an AI card proposal skips cards whose front
    // already exists in the target deck (and dups within the batch) instead of
    // creating them. Skipped rows are shown as "Duplicate".
    dropDuplicatesOnAdd: z.boolean().optional(),
  })
  .optional();

// Notification preferences. `kinds` maps notification kind (e.g.
// "dm.message") -> enabled; absent keys mean enabled. Read server-side by
// publishEvent() when projecting recipients, so a disabled kind stops new
// notifications at the source rather than hiding them client-side.
const notificationsSettingsSchema = z
  .object({
    kinds: z.record(z.string(), z.boolean()).optional(),
    // Email channel, per kind. Absent key = the kind's default in
    // lib/domain/notifications/email-preferences.ts (EMAIL_KIND_DEFAULTS).
    emailKinds: z.record(z.string(), z.boolean()).optional(),
    aiNotificationsEnabled: z.boolean().optional(),
  })
  .optional();

// Folder Studio. autoContextMode gates the AI-context refresh engine:
// "off" = manual Generate only; "on-access" = stale-while-revalidate when a
// context-consuming surface is opened; "on-access-sweep" adds the nightly
// cron drain. Artifact fields are user DEFAULTS — per-run choices in the
// Studio tool tiles override them. Model routing is NOT here (Feature
// Routing owns it); normalization lives in extensions/studio/settings.ts.
const studioSettingsSchema = z
  .object({
    autoContextMode: z
      .enum(["off", "on-access", "on-access-sweep"])
      .optional(),
    // Daily ceiling on auto-context LLM calls (packs + roll-ups). Manual
    // per-node Generate is not counted — a human click rate-limits itself.
    dailyCallCap: z.number().int().min(20).max(1000).optional(),
    reportDefaultVariant: z.string().min(1).max(60).optional(),
    quizQuestionCount: z.number().int().min(3).max(25).optional(),
    audioOverviewLength: z.enum(["brief", "standard"]).optional(),
    // Upper bound matches the slide-deck executor's schema cap (15).
    slideCount: z.number().int().min(4).max(15).optional(),
  })
  .optional();

// Research reader (RESEARCH-READER-PLAN.md §2.2.4): the user's institution,
// for the access ladder's "through your library" rung. Link templates only —
// no credentials are stored; the library's own login runs in the browser.
const researchSettingsSchema = z
  .object({
    institution: z
      .object({
        name: z.string().trim().max(120).optional(),
        /** OpenURL link resolver base, e.g. https://resolver.example.edu/openurl */
        openUrl: z.string().trim().url().regex(/^https:\/\//i, "must be an https:// address").max(500).optional().or(z.literal("")),
        /** EZproxy login prefix, e.g. https://ezproxy.example.edu/login?url= */
        ezproxy: z.string().trim().url().regex(/^https:\/\//i, "must be an https:// address").max(500).optional().or(z.literal("")),
      })
      .optional(),
  })
  .optional();

// How garden links open (MCP-APPS-PLAN §1.6). Values live in ONE place,
// lib/domain/content/open-link-preferences.ts; JSON column, so no migration.
const linksSettingsSchema = z
  .object({
    openIn: z.enum(OPEN_IN_VALUES).optional(),
    placement: z.enum(PLACEMENT_VALUES).optional(),
    aiOpen: z.enum(AI_OPEN_VALUES).optional(),
    arrangement: z.enum(ARRANGEMENT_VALUES).optional(),
  })
  .optional();

// What a site owner asks of crawlers, per site (MCP-APPS-PLAN §8, D21). Keyed by
// tenant id; a missing field means its default (lib/domain/publishing/agent-readable.ts).
const agentAccessSettingsSchema = z
  .object({
    sites: z
      .record(
        z.string(),
        z.object({
          search: z.boolean().optional(),
          aiInput: z.boolean().optional(),
          aiTrain: z.boolean().optional(),
          // Different rules for one page and everything under it (agent-readable.ts: normalizeOverrides).
          overrides: z
            .array(
              z.object({
                path: z.string().max(200),
                search: z.boolean().optional(),
                aiInput: z.boolean().optional(),
                aiTrain: z.boolean().optional(),
              }),
            )
            .max(20)
            .optional(),
        }),
      )
      .optional(),
  })
  .optional();

const sitePartsSchema = z.array(z.object({ id: z.string().max(20), on: z.boolean() })).max(8).optional();

// How each published site looks, keyed by tenant id. A missing field means its
// default (lib/domain/platform/site-brand.ts). JSON column, so no migration.
const siteAppearanceSettingsSchema = z
  .object({
    sites: z
      .record(
        z.string(),
        z.object({
          credit: z.boolean().optional(),
          themeSwitch: z.boolean().optional(),
          // A theme that no longer exists reads as none, so saving still works.
          theme: z.enum(THEME_IDS).optional().catch(undefined),
          tagline: z.string().max(160).optional(),
          parts: z.object({ front: sitePartsSchema, section: sitePartsSchema, article: sitePartsSchema }).optional(),
          home: z
            .object({
              kind: z.enum(["front", "section", "item", "url"]),
              id: z.string().max(64).optional(),
              url: z.string().max(500).optional(),
            })
            .optional(),
        }),
      )
      .optional(),
  })
  .optional();

// The garden canvas. JSON column, so no migration.
const gardenCanvasSettingsSchema = z
  .object({
    // An opening that no longer exists reads as none, so saving still works.
    opening: z.enum(GARDEN_OPENING_IDS).optional().catch(undefined),
  })
  .optional();

// Complete Settings Schema
export const userSettingsSchema = z.object({
  version: z.number().default(1),
  ui: uiSettingsSchema,
  files: fileSettingsSchema,
  fileTree: fileTreeSettingsSchema,
  external: externalSettingsSchema,
  search: searchSettingsSchema,
  editor: editorSettingsSchema,
  ai: aiSettingsSchema,
  exportBackup: exportBackupSettingsSchema,
  calendar: calendarSettingsSchema,
  periodicNotes: periodicNotesSettingsSchema,
  flashcards: flashcardsSettingsSchema,
  notifications: notificationsSettingsSchema,
  studio: studioSettingsSchema,
  research: researchSettingsSchema,
  links: linksSettingsSchema,
  agentAccess: agentAccessSettingsSchema,
  siteAppearance: siteAppearanceSettingsSchema,
  gardenCanvas: gardenCanvasSettingsSchema,
});

export type UserSettings = z.infer<typeof userSettingsSchema>;

/**
 * Database reads larger than this many estimated tokens ask for approval
 * (AI-BULK-ROW-READING-PLAN D3). Raised from 6k to 25k on 2026-09-30 (owner):
 * a whole evidence table or a job row with its full description ran 9–12k,
 * so every useful read paused the turn.
 */
export const BULK_READ_DEFAULT_TOKENS = 25_000;
/** The previous default — whole-snapshot saves wrote it into user profiles. */
export const LEGACY_BULK_READ_DEFAULT_TOKENS = 6_000;
export const BULK_READ_MIN_TOKENS = 1_000;
export const BULK_READ_MAX_TOKENS = 100_000;

/**
 * The threshold in force for a stored value. A stored 6,000 is the OLD
 * DEFAULT, not a choice: earlier whole-snapshot settings saves persisted it
 * for every user who never touched the field (prod 2026-09-30: the only
 * account held exactly 6000). Same precedent as the stored-4096 maxTokens
 * normalization. Any other stored value is the user's and is kept.
 */
export function effectiveBulkReadThreshold(stored: unknown): number {
  const n = typeof stored === "number" && Number.isFinite(stored) ? Math.floor(stored) : null;
  if (n === null || n <= 0 || n === LEGACY_BULK_READ_DEFAULT_TOKENS) return BULK_READ_DEFAULT_TOKENS;
  return Math.min(Math.max(n, BULK_READ_MIN_TOKENS), BULK_READ_MAX_TOKENS);
}

// Default settings (all optional fields filled with sensible defaults)
export const DEFAULT_SETTINGS: UserSettings = {
  version: 1,
  ui: {
    theme: "system",
    palette: DEFAULT_PALETTE_ID,
    fontSize: 14,
    openDestination: "fill",
    panelLayout: {
      leftSidebarWidth: 200,
      leftSidebarVisible: true,
      rightSidebarWidth: 300,
      rightSidebarVisible: true,
      rightSidebarActiveTab: "backlinks",
      statusBarVisible: true,
    },
  },
  files: {
    uploadMode: "automatic",
    officeViewerMode: "google-docs",
    onlyofficeServerUrl: null,
  },
  fileTree: {
    defaultFolderViewMode: "list",
    defaultFolderSortMode: "manual",
    showFileExtensions: false,
    compactMode: false,
  },
  external: {
    previewsEnabled: false, // Safe default: disabled
    allowAllDomains: false, // Require allowlist by default
    allowlistedHosts: [
      // Popular search engines
      "google.com",
      "*.google.com",
      "bing.com",
      "duckduckgo.com",

      // Social media & communication
      "twitter.com",
      "x.com",
      "linkedin.com",
      "facebook.com",
      "instagram.com",
      "reddit.com",
      "*.reddit.com",

      // Developer resources
      "github.com",
      "*.github.io",
      "gitlab.com",
      "stackoverflow.com",
      "*.stackoverflow.com",
      "npmjs.com",
      "*.npmjs.com",

      // Documentation sites
      "developer.mozilla.org",
      "docs.anthropic.com",
      "*.vercel.app",
      "nextjs.org",
      "reactjs.org",
      "react.dev",
      "nodejs.org",
      "python.org",
      "*.python.org",

      // News & media
      "*.wikipedia.org",
      "medium.com",
      "*.medium.com",
      "youtube.com",
      "*.youtube.com",
      "vimeo.com",

      // Productivity & tools
      "notion.so",
      "*.notion.site",
      "figma.com",
      "miro.com",
      "trello.com",
      "asana.com",
      "slack.com",

      // Cloud & storage
      "dropbox.com",
      "drive.google.com",
      "onedrive.live.com",
    ],
    allowHttp: false, // HTTPS-only by default
    bookmarkMetadata: {
      resourceTypes: [
        "article",
        "video",
        "song",
        "course",
        "lesson",
        "documentation",
        "repository",
        "package",
        "issue",
        "discussion",
        "social_post",
        "product",
        "service",
        "tool",
        "dataset",
        "paper",
        "book",
        "map_location",
        "profile",
        "organization",
        "unknown",
      ],
      resourceRelationships: [
        "cites",
        "supports",
        "contradicts",
        "explains",
        "teaches",
        "demonstrates",
        "implements",
        "depends_on",
        "uses",
        "compares",
        "evaluates",
        "archives",
        "inspired_by",
        "mentions",
        "related_to",
      ],
      userIntents: [
        "learn",
        "research",
        "build",
        "cite",
        "decide",
        "compare",
        "buy",
        "monitor",
        "archive",
        "share",
        "teach",
      ],
    },
  },
  search: {
    caseSensitive: false,
    useRegex: false,
    defaultFilters: [],
  },
  editor: {
    autoSave: true,
    autoSaveDelay: 2000,
    spellCheck: true,
    wordWrap: true,
  },
  ai: {
    enabled: true,
    providerId: "anthropic",
    modelId: "claude-sonnet-3-5",
    temperature: 0.7,
    // null = model maximum (catalog-resolved per executed model). A flat
    // numeric default here silently truncated reasoning-heavy models.
    maxTokens: null,
    bulkReadTokenThreshold: BULK_READ_DEFAULT_TOKENS,
    streamingEnabled: true,
    typingEffect: true,
    conversationHistory: true,
    monthlyTokenQuota: 100000,
    tokensUsedThisMonth: 0,
    autoSuggest: true,
    privacyMode: "full",
    toolConfig: {},
    showAiHighlight: true,
    showReasoning: true,
    showFollowUps: true,
    resumableStreams: true,
    folderAssistant: { enabled: true, recent: [] },
    scribe: { ledger: [], rungModels: {} },
  },
  exportBackup: {
    defaultFormat: "markdown",
    markdown: {
      includeMetadata: true,
      includeFrontmatter: true,
      preserveSemantics: true,
      wikiLinkStyle: "[[]]",
      codeBlockLanguagePrefix: true,
    },
    html: {
      standalone: true,
      includeCSS: true,
      theme: "auto",
      syntaxHighlight: true,
    },
    pdf: {
      pageSize: "A4",
      margins: { top: 72, right: 72, bottom: 72, left: 72 },
      headerFooter: true,
      includeTableOfContents: true,
      colorScheme: "color",
    },
    autoBackup: {
      enabled: false,
      frequency: "weekly",
      formats: ["markdown", "json"],
      storageProvider: "r2",
      includeDeleted: false,
      maxBackups: 30,
      lastBackupAt: null,
    },
    bulkExport: {
      batchSize: 50,
      compressionFormat: "zip",
      includeStructure: true,
      fileNaming: "slug",
    },
  },
  calendar: {
    defaultView: "dayGridMonth",
    defaultEventDurationMinutes: 60,
    showWeekends: true,
    showDeclinedEvents: true,
    firstDayOfWeek: 0,
  },
  periodicNotes: {
    daily: {
      enabled: true,
      folderId: null,
      filenameFormat: "YYYY-MM-DD",
      templateId: null,
      autoCreateOnOpen: false,
      nightOwlHour: 0,
    },
    weekly: {
      enabled: false,
      folderId: null,
      filenameFormat: "GGGG-[W]WW",
      templateId: null,
      autoCreateOnOpen: false,
      nightOwlHour: 0,
    },
    monthly: {
      enabled: false,
      folderId: null,
      filenameFormat: "YYYY-MM",
      templateId: null,
      autoCreateOnOpen: false,
      nightOwlHour: 0,
    },
    quarterly: {
      enabled: false,
      folderId: null,
      filenameFormat: "YYYY-[Q]Q",
      templateId: null,
      autoCreateOnOpen: false,
      nightOwlHour: 0,
    },
    yearly: {
      enabled: false,
      folderId: null,
      filenameFormat: "YYYY",
      templateId: null,
      autoCreateOnOpen: false,
      nightOwlHour: 0,
    },
  },
  flashcards: {
    lastUsedCategory: "General",
    lastUsedSubcategory: "",
    defaultFrontLabel: "Question",
    defaultBackLabel: "Answer",
    defaultReviewMode: "front_to_back",
    quickFireEnabled: false,
  },
  notifications: {
    kinds: {},
    aiNotificationsEnabled: true,
  },
  studio: {
    autoContextMode: "on-access",
    dailyCallCap: 200,
    reportDefaultVariant: "study-guide",
    quizQuestionCount: 8,
    audioOverviewLength: "standard",
    slideCount: 12,
  },
  research: {
    institution: {},
  },
  links: {
    openIn: DEFAULT_OPEN_IN,
    placement: DEFAULT_PLACEMENT,
    aiOpen: DEFAULT_AI_OPEN,
    arrangement: DEFAULT_ARRANGEMENT,
  },
  agentAccess: { sites: {} },
  siteAppearance: { sites: {} },
  gardenCanvas: { opening: DEFAULT_GARDEN_OPENING_ID },
};
