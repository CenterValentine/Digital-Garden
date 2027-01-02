/**
 * Slash Commands Extension
 *
 * Provides a command menu when user types "/" in the editor.
 * Built using @tiptap/suggestion extension.
 *
 * M6: Slash commands for quick content insertion (tables, images, etc.)
 * M7: Callout commands (note, tip, warning, danger, info)
 */

import { Extension } from "@tiptap/core";
import {
  AppWindow,
  Award,
  BookOpen,
  Bookmark,
  Bug,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  CheckCheck,
  ChevronDown,
  ChevronsDownUp,
  Clock,
  Code,
  Columns2,
  Columns3,
  DollarSign,
  EyeOff,
  FileText,
  FolderKanban,
  Footprints,
  Gauge,
  Hash,
  Heading,
  Heading1,
  Heading2,
  Heading3,
  HelpCircle,
  Highlighter,
  Image,
  Images,
  Info,
  Layers,
  LayoutGrid,
  LayoutPanelTop,
  Lightbulb,
  List,
  ListChecks,
  ListOrdered,
  ListTree,
  Mail,
  Megaphone,
  MessageSquare,
  MessageSquareQuote,
  Milestone,
  Minus,
  MoveVertical,
  Newspaper,
  OctagonAlert,
  PenTool,
  Quote,
  RectangleHorizontal,
  Rss,
  Scissors,
  SeparatorHorizontal,
  Shapes,
  Share2,
  Sparkles,
  SquareCheck,
  Star,
  Table,
  Table2,
  Tag,
  Tags,
  TextCursorInput,
  TextQuote,
  Timer,
  TrendingUp,
  TriangleAlert,
  User,
  Video,
  Volume2,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { Editor, Range } from "@tiptap/core";
import { ReactRenderer } from "@tiptap/react";
import Suggestion from "@tiptap/suggestion";
import { PluginKey, type EditorState } from "@tiptap/pm/state";
import tippy, { Instance as TippyInstance } from "tippy.js";
import { SlashCommandsList, type SlashCommandsListRef } from "./slash-commands-menu";
import { getExtensionSlashCommands } from "@/lib/extensions/editor-client-registry";
import { useTimestampFormatStore } from "@/state/timestamp-format-store";
import { useSettingsStore } from "@/state/settings-store";
import { openFeedbackDialog } from "@/state/feedback-dialog-store";
import { FEEDBACK_REPO_DEFAULT } from "@/lib/domain/feedback/issue-templates";
import { getDefaultPeriodicSummaryDate } from "@/lib/domain/periodic-summary";
import { createDefaultStopwatchAttrs } from "@/lib/domain/stopwatch";
import { createDefaultHabitTrackerAttrs } from "../extensions/blocks/habit-tracker";

// Plugin key for slash commands
export const slashCommandsPluginKey = new PluginKey("slashCommands");

/** Slash command category — drives the tab filter in SlashCommandsList. */
export type SlashCommandKind = "editor" | "published";

// Available slash commands
export interface SlashCommand {
  title: string;
  description: string;
  /** A Lucide icon component (preferred) or a short glyph string. */
  icon: LucideIcon | string;
  command: ({ editor, range }: { editor: Editor; range: Range }) => void;
  aliases?: string[];
  /**
   * Category for tab filtering. Defaults to "editor" when omitted.
   * Mark publishing-extension blocks (PostCard, ProjectCard, Hero, etc.)
   * as "published" so the Editor tab stays focused on note-taking blocks.
   */
  kind?: SlashCommandKind;
}

interface SlashAllowProps {
  state: EditorState;
  range: Range;
}

interface SlashSuggestionCommandProps {
  editor: Editor;
  range: Range;
  props: SlashCommand;
}

interface SlashSuggestionItemsProps {
  query: string;
  editor: Editor;
}

interface SlashSuggestionRenderProps {
  editor: Editor;
  clientRect?: (() => DOMRect | null) | null;
  event: KeyboardEvent;
}

/**
 * Get available slash commands
 *
 * TODO: You can customize this list based on your needs.
 * Add/remove commands, change descriptions, or add new shortcuts.
 */
export function getSlashCommands(): SlashCommand[] {
  return [
    {
      title: "Heading 1",
      description: "Large section heading",
      icon: Heading1,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setNode("heading", { level: 1 })
          .run();
      },
      aliases: ["h1", "title"],
    },
    {
      title: "Heading 2",
      description: "Medium section heading",
      icon: Heading2,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setNode("heading", { level: 2 })
          .run();
      },
      aliases: ["h2", "subtitle"],
    },
    {
      title: "Heading 3",
      description: "Small section heading",
      icon: Heading3,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setNode("heading", { level: 3 })
          .run();
      },
      aliases: ["h3"],
    },
    {
      title: "Private",
      description: "Comment out this block — hidden from AI, publishing and search",
      icon: EyeOff,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).setPrivateBlock().run();
      },
      aliases: ["comment", "hidden", "%%", "commented"],
    },
    {
      title: "Table",
      description: "Insert a 3×3 table with header row",
      icon: Table,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
          .run();
      },
      aliases: ["grid"],
    },
    {
      title: "Task List",
      description: "Create a checklist",
      icon: ListChecks,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .toggleTaskList()
          .run();
      },
      aliases: ["todo", "checklist", "checkbox"],
    },
    {
      title: "Bullet List",
      description: "Create a bulleted list",
      icon: List,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .toggleBulletList()
          .run();
      },
      aliases: ["ul", "unordered"],
    },
    {
      title: "Numbered List",
      description: "Create a numbered list",
      icon: ListOrdered,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .toggleOrderedList()
          .run();
      },
      aliases: ["ol", "ordered", "number"],
    },
    {
      title: "Quote",
      description: "Insert a blockquote",
      icon: TextQuote,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .toggleBlockquote()
          .run();
      },
      aliases: ["blockquote"],
    },
    {
      title: "Audio",
      description: "Embed an audio file — upload via inline player",
      icon: Volume2,
      command: ({ editor, range }) => {
        // Insert in empty-state (src=null); the NodeView's empty state
        // shows a file picker + drop zone until the user uploads.
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({ type: "audioEmbed", attrs: {} })
          .run();
      },
      aliases: [
        "audio",
        "sound",
        "mp3",
        "music",
        "voice",
        "podcast",
        "recording",
        "pronunciation",
      ],
    },
    {
      title: "Flashcards",
      description:
        "Embed a flashcard deck — tap to flip, Play opens the FSRS review overlay",
      icon: Layers,
      command: ({ editor, range }) => {
        // Insert with deckId=null; the NodeView shows a "pick a deck"
        // affordance until the user attaches one via block properties
        // (Session 5 will add an inline deck-picker dialog here).
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({ type: "flashcardEmbed", attrs: {} })
          .run();
      },
      aliases: [
        "flashcard",
        "flashcards",
        "deck",
        "review",
        "study",
        "anki",
        "fsrs",
        "spaced",
        "repetition",
      ],
    },
    {
      title: "Note Window",
      description:
        "Window another note's content in place — view, edit, retarget, or create a new note",
      icon: AppWindow,
      command: ({ editor, range }) => {
        // Insert with targetContentId=null; the NodeView shows the target
        // picker until the user aims the window at a note. Height honors
        // the user's persisted default (last height they set) when present.
        const storedHeight =
          useSettingsStore.getState().editor?.noteWindowDefaultHeight;
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({
            type: "noteWindow",
            attrs: storedHeight ? { height: storedHeight } : {},
          })
          .run();
      },
      aliases: [
        "window",
        "notewindow",
        "embed",
        "mirror",
        "portal",
        "note",
        "transclude",
        "transclusion",
      ],
    },
    {
      title: "Highlight to Flashcard",
      description:
        "Pick a deck, then highlight the FRONT and BACK passages — the highlights persist privately, never published",
      icon: Highlighter,
      command: ({ editor, range }) => {
        // Remove the slash trigger so the user can immediately start
        // highlighting without leftover "/" characters in the doc.
        editor.chain().focus().deleteRange(range).run();
        // The flashcards extension client owns the deck-picker flow.
        // Dispatching an event keeps slash-commands free of fetch/UI
        // concerns and lets the same trigger be reused later (e.g.,
        // from the editor toolbar or a context menu).
        window.dispatchEvent(new CustomEvent("dg:flashcard-selection-start"));
      },
      aliases: [
        "fc-mark",
        "flashcard-select",
        "highlight-card",
        "selection-flashcard",
        "fc-select",
      ],
    },
    {
      title: "Pull Quote",
      description: "Styled quote block — 7 visual variants (bordered, card, featured…)",
      icon: Quote,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({ type: "pullQuote", attrs: { variant: "bordered" } })
          .run();
      },
      aliases: ["pullquote", "highlight", "featured", "citation", "pull"],
      kind: "published",
    },
    {
      title: "Table of Contents",
      description: "Auto-generated outline of document headings",
      icon: ListTree,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({ type: "tableOfContents", attrs: {} })
          .run();
      },
      aliases: ["toc", "contents", "outline", "navigation", "index", "headings"],
      kind: "published",
    },
    {
      title: "Gallery",
      description: "Image gallery — grid, masonry, or carousel",
      icon: Images,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "gallery", attrs: {} }).run();
      },
      aliases: ["gallery", "images", "photos", "grid", "carousel"],
      kind: "published",
    },
    {
      title: "Hero Image",
      description: "Full-width banner with headline and optional CTA",
      icon: Image,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "heroImage", attrs: {} }).run();
      },
      aliases: ["hero", "banner", "header", "cover", "fullwidth"],
      kind: "published",
    },
    {
      title: "Post Card",
      description: "Blog post preview card with cover, title, and tags",
      icon: Newspaper,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "postCard", attrs: {} }).run();
      },
      aliases: ["postcard", "post", "blog", "article", "preview"],
      kind: "published",
    },
    {
      title: "Project Card",
      description: "Project showcase card with tech stack and links",
      icon: FolderKanban,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "projectCard", attrs: {} }).run();
      },
      aliases: ["projectcard", "project", "portfolio", "showcase"],
      kind: "published",
    },
    {
      title: "Recent Posts",
      description: "Dynamic list of recent posts from a publishing path",
      icon: Rss,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "recentPosts", attrs: {} }).run();
      },
      aliases: ["recentposts", "recent", "feed", "posts", "dynamic"],
      kind: "published",
    },
    {
      title: "Timeline",
      description: "Ordered chronology of events — 10 visual variants",
      icon: Milestone,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "timeline", attrs: {} }).run();
      },
      aliases: ["timeline", "history", "events", "chronology", "milestones"],
      kind: "published",
    },
    {
      title: "Stat Block",
      description: "Single large metric display with optional animation",
      icon: TrendingUp,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "statBlock", attrs: {} }).run();
      },
      aliases: ["stat", "metric", "number", "kpi", "counter"],
      kind: "published",
    },
    {
      title: "Metrics Strip",
      description: "Horizontal row of multiple metrics and KPIs",
      icon: Gauge,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "metricsStrip", attrs: {} }).run();
      },
      aliases: ["metrics", "kpi", "stats", "strip", "numbers"],
      kind: "published",
    },
    {
      title: "Process Steps",
      description: "Step-by-step process or how-to list — 6 variants",
      icon: Footprints,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "processSteps", attrs: {} }).run();
      },
      aliases: ["steps", "process", "how-to", "guide", "workflow", "numbered"],
      kind: "published",
    },
    // ── W5 ──────────────────────────────────────────────────────────────────
    {
      title: "Testimonial",
      description: "Quote from a person with avatar, name, title, and star rating",
      icon: MessageSquareQuote,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "testimonialCard", attrs: {} }).run();
      },
      aliases: ["testimonial", "quote", "review", "feedback", "star"],
      kind: "published",
    },
    {
      title: "CTA Banner",
      description: "Call-to-action section with headline and buttons",
      icon: Megaphone,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "ctaBanner", attrs: {} }).run();
      },
      aliases: ["cta", "call to action", "banner", "button", "conversion"],
      kind: "published",
    },
    // ── W6 ──────────────────────────────────────────────────────────────────
    {
      title: "Video",
      description: "Embed a YouTube, Vimeo, or direct video URL",
      icon: Video,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "videoEmbed", attrs: {} }).run();
      },
      aliases: ["video", "youtube", "vimeo", "embed", "player", "media"],
      kind: "published",
    },
    // ── W7 ──────────────────────────────────────────────────────────────────
    {
      title: "FAQ",
      description: "Collapsible question/answer accordion",
      icon: HelpCircle,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "faqAccordion", attrs: {} }).run();
      },
      aliases: ["faq", "questions", "accordion", "help", "support"],
      kind: "published",
    },
    {
      title: "Feature List",
      description: "Grid of features/benefits with icon and description",
      icon: LayoutGrid,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "featureList", attrs: {} }).run();
      },
      aliases: ["features", "benefits", "grid", "icons", "services"],
      kind: "published",
    },
    // ── W8 ──────────────────────────────────────────────────────────────────
    {
      title: "Person Card",
      description: "Profile card with photo, name, bio, and social links",
      icon: User,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "personCard", attrs: {} }).run();
      },
      aliases: ["person", "profile", "team", "author", "bio", "about"],
      kind: "published",
    },
    {
      title: "Newsletter Signup",
      description: "Email capture form with configurable endpoint",
      icon: Mail,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "newsletterSignup", attrs: {} }).run();
      },
      aliases: ["newsletter", "email", "subscribe", "signup", "form"],
      kind: "published",
    },
    // ── W9 ──────────────────────────────────────────────────────────────────
    {
      title: "Logo Strip",
      description: "Horizontal row of partner or client logos",
      icon: Shapes,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "logoStrip", attrs: {} }).run();
      },
      aliases: ["logos", "brand", "partner", "client", "sponsor"],
      kind: "published",
    },
    {
      title: "Social Links",
      description: "Row of social media profile links",
      icon: Share2,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "socialLinks", attrs: {} }).run();
      },
      aliases: ["social", "links", "twitter", "github", "linkedin", "follow"],
      kind: "published",
    },
    {
      title: "Pricing Card",
      description: "Single pricing tier with features and CTA button",
      icon: DollarSign,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "pricingCard", attrs: {} }).run();
      },
      aliases: ["pricing", "plan", "tier", "price", "subscription"],
      kind: "published",
    },
    // ── W10 ─────────────────────────────────────────────────────────────────
    {
      title: "Spacer",
      description: "Invisible vertical space for layout control",
      icon: MoveVertical,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "spacer", attrs: {} }).run();
      },
      aliases: ["spacer", "space", "gap", "padding", "blank"],
      kind: "published",
    },
    {
      title: "Skill Badges",
      description: "Grid of technology/skill pill badges",
      icon: Award,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "skillBadges", attrs: {} }).run();
      },
      aliases: ["skills", "tech", "stack", "badges", "technologies", "expertise"],
      kind: "published",
    },
    {
      title: "Bookmark Card",
      description: "Styled link card with title, description, and preview image",
      icon: Bookmark,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "bookmarkCard", attrs: {} }).run();
      },
      aliases: ["bookmark", "link", "card", "preview", "resource", "reading"],
      kind: "published",
    },
    {
      title: "Tag Cloud",
      description: "Browsable topic tags with optional links and sizing",
      icon: Tags,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "tagCloud", attrs: {} }).run();
      },
      aliases: ["tags", "cloud", "topics", "categories", "browse"],
      kind: "published",
    },
    // ── W11 ─────────────────────────────────────────────────────────────────
    {
      title: "Stats Table",
      description: "Vertical key/value list for case study outcomes and mixed-unit metrics",
      icon: Table2,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range)
          .insertContent({ type: "statsTable", attrs: {} }).run();
      },
      aliases: ["stats", "table", "outcomes", "case study", "results", "kv", "key value", "metrics", "facts", "pills", "skills", "tools"],
      kind: "published",
    },
    {
      title: "Code Block",
      description: "Insert a code block",
      icon: Code,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .toggleCodeBlock()
          .run();
      },
      aliases: ["codeblock", "pre"],
    },
    {
      title: "Divider",
      description: "Insert a horizontal rule",
      icon: Minus,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setHorizontalRule()
          .run();
      },
      aliases: ["hr", "horizontal", "line", "separator"],
    },
    // M7: Callout commands
    {
      title: "Callout: Note",
      description: "Blue informational callout",
      icon: Info,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setCallout({ type: "note" })
          .run();
      },
      aliases: ["note", "info-note"],
    },
    {
      title: "Callout: Tip",
      description: "Green helpful tip callout",
      icon: Lightbulb,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setCallout({ type: "tip" })
          .run();
      },
      aliases: ["tip", "hint", "suggestion"],
    },
    {
      title: "Callout: Warning",
      description: "Yellow warning callout",
      icon: TriangleAlert,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setCallout({ type: "warning" })
          .run();
      },
      aliases: ["warning", "caution", "attention"],
    },
    {
      title: "Callout: Danger",
      description: "Red critical danger callout",
      icon: OctagonAlert,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setCallout({ type: "danger" })
          .run();
      },
      aliases: ["danger", "error", "critical"],
    },
    {
      title: "Callout: Info",
      description: "Purple informational callout",
      icon: BookOpen,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .setCallout({ type: "info" })
          .run();
      },
      aliases: ["information", "details"],
    },
    // Sprint 37: Image insert
    {
      title: "Image",
      description: "Upload or insert an image",
      icon: Image,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        window.dispatchEvent(new CustomEvent("editor-image-upload"));
      },
      aliases: ["img", "picture", "photo"],
    },
    // AI image generation — opens the same AiImageGenDialog used by the
    // file-tree right-click flow, but on success dispatches the existing
    // `insert-ai-image` event so the image lands inline at the cursor.
    // MarkdownEditor mounts the dialog in response to this event.
    {
      title: "AI Image",
      description: "Generate an image with AI and insert at cursor",
      icon: Sparkles,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        window.dispatchEvent(new CustomEvent("editor-open-ai-image"));
      },
      aliases: ["ai-image", "generate image", "dalle", "imagen", "ai picture"],
    },
    // M6: Tag insertion
    {
      title: "Tag",
      description: "Insert a tag (or type # directly)",
      icon: Tag,
      command: ({ editor, range }) => {
        // Insert # character to trigger tag autocomplete
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent("#")
          .run();
      },
      aliases: ["hashtag", "label"],
    },
    // Sprint 44: Layout blocks
    {
      title: "Text Columns",
      description: "Multi-column text layout (2-4 columns)",
      icon: Columns3,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "columns",
          attrs: { columnCount: 2 },
          content: [
            { type: "column", content: [{ type: "paragraph" }] },
            { type: "column", content: [{ type: "paragraph" }] },
          ],
        }).run();
      },
      aliases: ["col", "columns", "layout", "grid", "split", "side"],
    },
    {
      title: "Block Column",
      description: "Multi-column layout for inserting blocks",
      icon: Columns2,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "blockColumns",
          attrs: { columnCount: 2 },
          content: [
            { type: "blockColumn", content: [{ type: "paragraph" }] },
            { type: "blockColumn", content: [{ type: "paragraph" }] },
          ],
        }).run();
      },
      aliases: ["block-columns", "bcol", "block col", "blocks layout"],
    },
    {
      title: "Tabs",
      description: "Tabbed content panels",
      icon: LayoutPanelTop,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "tabs",
          attrs: { tabLabels: ["Tab 1", "Tab 2"] },
          content: [
            { type: "tabPanel", attrs: { label: "Tab 1" }, content: [{ type: "paragraph" }] },
            { type: "tabPanel", attrs: { label: "Tab 2" }, content: [{ type: "paragraph" }] },
          ],
        }).run();
      },
      aliases: ["tab", "tabs", "panel", "panels"],
    },
    {
      // Node type stays "accordion"; "Pocket" is the name people see.
      title: "Pocket",
      description: "Tuck a detail away mid-section",
      icon: ChevronsDownUp,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "accordion",
          attrs: {
            headerText: "",
            headerLevel: "2",
            openBehavior: "lastInteraction",
            openState: true,
            showContainer: false,
            showDivider: false,
          },
          content: [{ type: "paragraph" }],
        }).run();
      },
      // "accordian" is a common misspelling; the menu matches by substring.
      aliases: ["accordion", "accordian", "collapse", "collapsible", "fold", "drawer", "expand", "toggle"],
    },
    {
      title: "Card",
      description: "Styled content card panel",
      icon: RectangleHorizontal,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "cardPanel",
          attrs: {},
          content: [{ type: "paragraph" }],
        }).run();
      },
      aliases: ["card", "panel", "box", "container"],
    },
    {
      title: "Section Header",
      description: "Section heading with divider",
      icon: Heading,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "sectionHeader",
          attrs: { level: 1 },
        }).run();
      },
      aliases: ["section", "header", "sectionheader", "sh"],
    },
    {
      title: "Block Divider",
      description: "Decorative block separator",
      icon: SeparatorHorizontal,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "blockDivider",
          attrs: {},
        }).run();
      },
      aliases: ["divider", "blockdivider", "separator", "line"],
    },
    // Sprint 46: Form/input blocks
    {
      title: "Text Input",
      description: "Single-line or multi-line text field",
      icon: TextCursorInput,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "textInput",
          attrs: { label: "Label", placeholder: "Enter text..." },
        }).run();
      },
      aliases: ["input", "text", "field", "textinput"],
    },
    {
      title: "Select / Dropdown",
      description: "Dropdown selection field",
      icon: ChevronDown,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "selectInput",
          attrs: { label: "Choose", options: ["Option 1", "Option 2"] },
        }).run();
      },
      aliases: ["select", "dropdown", "choice", "options"],
    },
    {
      title: "Checkbox",
      description: "Checkbox or checkbox group",
      icon: SquareCheck,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "checkboxInput",
          attrs: { label: "Check this" },
        }).run();
      },
      aliases: ["checkbox", "check", "boolean"],
    },
    {
      title: "Date Input",
      description: "Date or date-time field",
      icon: CalendarDays,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "dateInput",
          attrs: { label: "Date" },
        }).run();
      },
      aliases: ["date", "datepicker", "calendar", "time"],
    },
    {
      title: "Number Input",
      description: "Numeric input field",
      icon: Hash,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "numberInput",
          attrs: { label: "Value" },
        }).run();
      },
      aliases: ["number", "numeric", "quantity", "count"],
    },
    {
      title: "Rating",
      description: "Star rating or score field",
      icon: Star,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "ratingInput",
          attrs: { label: "Rating", maxRating: 5 },
        }).run();
      },
      aliases: ["rating", "stars", "score", "review"],
    },
    {
      title: "Chat",
      description: "Start an AI chat in this note, or show an existing one",
      icon: MessageSquare,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).insertContent({
          type: "promptInput",
          // The id keeps this block's unsent draft apart from its neighbours'.
          attrs: { blockId: crypto.randomUUID() },
        }).run();
      },
      aliases: ["prompt", "chat", "ai", "ask", "conversation", "assistant"],
    },
    {
      title: "Daily Summary",
      description: "Files created or edited during one workday",
      icon: CalendarCheck,
      command: ({ editor, range }) => {
        const blockId = crypto.randomUUID();
        editor.chain().focus().deleteRange(range).insertContent({
          type: "dailySummary",
          attrs: {
            blockId,
            blockType: "dailySummary",
            summaryDate: getDefaultPeriodicSummaryDate("daily"),
            workdayCutoffHour: 0,
            pathOrder: "Root > File",
            showBackground: true,
            showBorder: true,
          },
        }).run();
      },
      aliases: ["daily summary", "day summary", "activity", "worklog"],
    },
    {
      title: "Weekly Summary",
      description: "Files created or edited during one ISO week",
      icon: CalendarRange,
      command: ({ editor, range }) => {
        const blockId = crypto.randomUUID();
        editor.chain().focus().deleteRange(range).insertContent({
          type: "weeklySummary",
          attrs: {
            blockId,
            blockType: "weeklySummary",
            weekStartDate: getDefaultPeriodicSummaryDate("weekly"),
            workdayCutoffHour: 0,
            pathOrder: "Root > File",
            showBackground: true,
            showBorder: true,
          },
        }).run();
      },
      aliases: ["weekly summary", "week summary", "activity", "worklog"],
    },
    {
      title: "Habit Tracker",
      description: "Track habits in monthly, weekly, or streak layouts",
      icon: CheckCheck,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({
            type: "habitTracker",
            attrs: createDefaultHabitTrackerAttrs(),
          })
          .run();
      },
      aliases: ["habit", "tracker", "streak", "checkins", "routine"],
    },
    {
      title: "Stopwatch",
      description: "Persisted stopwatch with laps and style variants",
      icon: Timer,
      command: ({ editor, range }) => {
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent({
            type: "stopwatch",
            attrs: createDefaultStopwatchAttrs(),
          })
          .run();
      },
      aliases: ["stopwatch", "timer", "lap", "elapsed", "clock"],
    },
    // Epoch 11 Sprint 45: Template + Snippet insertion
    {
      title: "Template",
      description: "Insert a saved content template",
      icon: FileText,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        window.dispatchEvent(new CustomEvent("open-template-picker", { detail: { editor } }));
      },
      aliases: ["tpl", "templates"],
    },
    {
      title: "Snippet",
      description: "Insert a reusable text snippet",
      icon: Scissors,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        window.dispatchEvent(new CustomEvent("open-snippet-picker", { detail: { editor } }));
      },
      aliases: ["snip", "snippets", "reusable"],
    },
    // upnext: Inline timestamp — flows inside text, click to set format/mode
    {
      title: "Timestamp",
      description: "Insert today's date inline — click to set format & mode",
      icon: Clock,
      command: ({ editor, range }) => {
        const { defaultFormat, defaultMode } = useTimestampFormatStore.getState();
        const d = new Date();
        const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        editor.chain().focus().deleteRange(range).insertContent({
          type: "inlineTimestamp",
          attrs: { isoDate: iso, format: defaultFormat, mode: defaultMode },
        }).run();
      },
      aliases: ["date", "today", "now", "stamp", "datestamp"],
    },
    {
      title: "Drawing",
      description: "Embed a hand-drawn whiteboard canvas",
      icon: PenTool,
      command: ({ editor, range }) => {
        // Create-then-insert pattern: dispatch an event to MarkdownEditor,
        // which has the note context (parentId, contentId) needed for the
        // POST. The listener creates the visualization first and only then
        // inserts a fully-formed block (with contentId already set). This
        // avoids the collaboration sync race where an unbound block can be
        // dropped by Y.js reconciliation before its contentId lands.
        editor.chain().focus().deleteRange(range).run();
        window.dispatchEvent(
          new CustomEvent("create-diagram-block", {
            // `editor` addresses the event: with Note Windows (and split
            // panes) MULTIPLE MarkdownEditors are mounted and all hear
            // this window-level event — only the originating editor may
            // handle it, or every open document gets a diagram inserted.
            detail: { engine: "excalidraw", defaultTitle: "Untitled Drawing", editor },
          })
        );
      },
      aliases: ["excalidraw", "drawing", "canvas", "whiteboard", "sketch", "freehand"],
    },
    {
      title: "Mermaid Diagram",
      description: "Embed a text-based flowchart or diagram",
      icon: Workflow,
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        window.dispatchEvent(
          new CustomEvent("create-diagram-block", {
            // Addressed to the originating editor — see the Drawing entry.
            detail: { engine: "mermaid", defaultTitle: "Untitled Diagram", editor },
          })
        );
      },
      aliases: ["mermaid", "diagram", "flowchart", "graph", "chart", "sequence"],
    },
    ...getExtensionSlashCommands(),
    // Report Issue - Always at the bottom
    {
      title: "Report an Issue",
      description: "Report a bug or request a feature",
      icon: Bug,
      command: ({ editor, range }) => {
        // Delete the slash command text
        editor.chain().focus().deleteRange(range).run();
        // The in-app form (mounted with the nav bar); an editor with no nav
        // bar (embeds) has no dialog host, so it opens GitHub instead.
        if (!openFeedbackDialog("bug")) {
          window.open(
            `https://github.com/${FEEDBACK_REPO_DEFAULT}/issues/new`,
            "_blank",
            "noopener,noreferrer",
          );
        }
      },
      aliases: ["bug", "issue", "feedback", "report"],
    },
  ];
}

/**
 * Slash Commands Extension
 *
 * Triggers a command menu when "/" is typed.
 */
export const SlashCommands = Extension.create({
  name: "slashCommands",

  addOptions() {
    return {
      suggestion: {
        char: "/",
        pluginKey: slashCommandsPluginKey,
        // Only trigger on first character of an empty line
        allow: ({ state, range }: SlashAllowProps) => {
          const $from = state.doc.resolve(range.from);
          // Trigger must be at the beginning of the parent node
          if ($from.parentOffset !== 0) {
            return false;
          }
          // Parent must only contain the suggestion text (was empty before /)
          const suggestionText = state.doc.textBetween(range.from, range.to, "");
          if ($from.parent.textContent !== suggestionText) {
            return false;
          }
          return true;
        },
        command: ({ editor, range, props }: SlashSuggestionCommandProps) => {
          props.command({ editor, range });
        },
        items: ({ query }: SlashSuggestionItemsProps) => {
          const commands = getSlashCommands();

          return commands.filter((item) => {
            // Search in title, description, and aliases
            const searchText = `${item.title} ${item.description} ${item.aliases?.join(" ") || ""}`.toLowerCase();
            return searchText.includes(query.toLowerCase());
          });
        },
        render: () => {
          // May be unassigned when the plugin delivers onUpdate/onKeyDown
          // before onStart (async items()) or after onExit tore them down.
          let component: ReactRenderer<SlashCommandsListRef> | undefined;
          let popup: TippyInstance[] | undefined;

          return {
            onStart: (props: SlashSuggestionRenderProps) => {
              component = new ReactRenderer(SlashCommandsList, {
                props,
                editor: props.editor,
              });

              if (!props.clientRect) {
                return;
              }

              popup = tippy("body", {
                getReferenceClientRect: props.clientRect,
                appendTo: () => document.body,
                content: component.element,
                showOnCreate: true,
                interactive: true,
                trigger: "manual",
                placement: "bottom-start",
              });
            },

            onUpdate(props: SlashSuggestionRenderProps) {
              component?.updateProps(props);

              if (!props.clientRect) {
                return;
              }

              popup?.[0]?.setProps({
                getReferenceClientRect: props.clientRect,
              });
            },

            onKeyDown(props: SlashSuggestionRenderProps) {
              if (props.event.key === "Escape") {
                popup?.[0]?.hide();
                return true;
              }

              return component?.ref?.onKeyDown(props) ?? false;
            },

            onExit() {
              popup?.[0]?.destroy();
              component?.destroy();
            },
          };
        },
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        ...this.options.suggestion,
      }),
    ];
  },
});
