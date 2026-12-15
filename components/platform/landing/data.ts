/**
 * The landing page's copy, kept apart from its motion code. Lifted from
 * docs/design/thinketh-handoff/Thinketh Landing - Cinematic v3.dc.html.
 */

/** James Allen, As a Man Thinketh (1903). Index 0 always plays first. */
export const ALLEN_QUOTES = [
  "A man’s mind may be likened to a garden, which may be intelligently cultivated or allowed to run wild.",
  "As a man thinketh in his heart, so is he.",
  "Thought allied fearlessly to purpose becomes creative force.",
  "Every action and feeling is preceded by a thought.",
  "Dream lofty dreams, and as you dream, so shall you become.",
  "The vision that you glorify in your mind, the ideal that you enthrone in your heart, this you will build your life by.",
  "Mind is the Master-power that moulds and makes.",
  "Men do not attract that which they want, but that which they are.",
  "Until thought is linked with purpose there is no intelligent accomplishment.",
  "The outer world of circumstance shapes itself to the inner world of thought.",
  "Act is the blossom of thought, and joy and suffering are its fruits.",
  "Good thoughts and actions can never produce bad results.",
  "Self-control is strength; right thought is mastery; calmness is power.",
  "A man is literally what he thinks, his character being the complete sum of all his thoughts.",
  "Dreams are the seedlings of realities.",
  "The dreamers are the saviours of the world.",
] as const;

export type LifecycleScreen = "capture" | "organize" | "nurture" | "grow" | "share";

export const CHAPTERS: ReadonlyArray<{ title: string; screen: LifecycleScreen; line: string; crumb: string }> = [
  {
    title: "Capture",
    screen: "capture",
    crumb: "cobrowser · hbr.org/small-teams",
    line: "Catch a thought wherever it starts. Pages, papers, books, voice notes, photos and PDFs land in one garden from desktop, phone or any AI over MCP.",
  },
  {
    title: "Organize",
    screen: "organize",
    crumb: "my garden / daily / jul 27",
    line: "Nest workspaces, pin them to folders, or let the AI file for you. Link ideas as you write and your thinking forms a web. Databases and maps show it as tables, boards or graphs.",
  },
  {
    title: "Nurture",
    screen: "nurture",
    crumb: "review · 12 due today",
    line: "Keeping notes is the easy part; getting them back is where most apps fail. Flashcards, speed reading, audio and AI quizzes return ideas, with reminders tied to your calendar and contacts.",
  },
  {
    title: "Grow",
    screen: "grow",
    crumb: "assistant · reading your garden",
    line: "Over time your garden starts to produce: answers, drafts, plans and charters that keep working between visits. You set the AI’s limits and see every edit, so you can rely on it for years.",
  },
  {
    title: "Share",
    screen: "share",
    crumb: "share · small teams, whole funnels",
    line: "Write and comment together in real time, publish any note as a page at your own address, share charters as templates, and export to Markdown, PDF, Word or Google Docs.",
  },
];

export const RSVP_WORDS =
  "Most companies split growth into slices: one team for ads, one for onboarding, one for retention. Small teams that own the whole funnel learn faster.".split(
    " ",
  );

/* ─── Ownership sentence builder ─────────────────────────────────────── */

export type OwnKey = "app" | "db" | "files" | "ai" | "addr";
export type OwnState = Record<OwnKey, string>;

export const OWN_LAYERS: ReadonlyArray<{ key: OwnKey; lead: string; opts: ReadonlyArray<{ id: string; s: string; yours?: boolean }> }> = [
  { key: "app", lead: "Your garden runs on", opts: [{ id: "ours", s: "our servers" }, { id: "self", s: "your own server", yours: true }] },
  { key: "db", lead: "keeps notes in", opts: [{ id: "ours", s: "our database" }, { id: "yours", s: "your own database", yours: true }] },
  {
    key: "files",
    lead: "keeps attachments in",
    opts: [
      { id: "ours", s: "our storage" },
      { id: "s3", s: "your S3 bucket", yours: true },
      { id: "r2", s: "your R2 bucket", yours: true },
      { id: "cld", s: "your Cloudinary account", yours: true },
    ],
  },
  {
    key: "ai",
    lead: "thinks with",
    opts: [
      { id: "ours", s: "the models we provide" },
      { id: "chatgpt", s: "your ChatGPT plan", yours: true },
      { id: "claude", s: "your Claude plan", yours: true },
      { id: "gemini", s: "your Gemini plan", yours: true },
    ],
  },
  {
    key: "addr",
    lead: "and is published at",
    opts: [
      { id: "free", s: "yourname.thinketh.is" },
      { id: "domain", s: "notes.yoursite.com", yours: true },
      { id: "link", s: "thinketh.is/u/yourname" },
    ],
  },
];

export const OWN_PRESETS: ReadonlyArray<{ label: string; v: OwnState }> = [
  { label: "Ready to go", v: { app: "ours", db: "ours", files: "ours", ai: "ours", addr: "free" } },
  { label: "Bring your AI", v: { app: "ours", db: "ours", files: "ours", ai: "claude", addr: "domain" } },
  { label: "Fully yours", v: { app: "self", db: "yours", files: "s3", ai: "claude", addr: "domain" } },
];

/* ─── Everything inside ─────────────────────────────────────────────── */

export interface CatalogRow {
  /** Anchor id; row 07 is `#publish` (the nav's Publishing link opens it). */
  id?: string;
  chapter: string;
  title: string;
  summary: string;
  features: ReadonlyArray<readonly [string, string]>;
}

export const CATALOG: readonly CatalogRow[] = [
  {
    chapter: "01 · writing",
    title: "A place that's a pleasure to write in",
    summary: "Rich enough for real thinking, quiet enough to disappear.",
    features: [
      ["Type / for anything", "Headings, callouts, tables, columns, tabs — without leaving the keys."],
      ["Today's page", "Daily and weekly notes, always one keystroke away."],
      ["Speak your notes", "Dictate a thought and have it transcribed cleanly."],
      ["Sketches & diagrams", "Draw a flow or a shape right in the page and edit it later."],
      ["Images that behave", "Drag to resize, wrap text, and lay a page out properly."],
      ["Templates", "Save any page shape you like and reuse it forever."],
    ],
  },
  {
    chapter: "02 · gathering",
    title: "Everything you find, in one place",
    summary: "The web, your files, your reading — all landing in the same garden.",
    features: [
      ["Browser clipper", "Save a page, a quote, or a highlight from anywhere on the web."],
      ["Link previews", "Paste a URL and get a proper card instead of a naked link."],
      ["Files & PDFs", "Attach documents to notes and search inside them."],
      ["Search that finds it", "Every word of every note, instantly, filtered how you like."],
      ["Speed reader", "Push through long material one word at a time."],
    ],
  },
  {
    chapter: "03 · connections",
    title: "Ideas, in relation to each other",
    summary: "Links turn a folder of files into something that thinks with you.",
    features: [
      ["Link any note", "Type [[ and pick — the core gesture of the whole system."],
      ["What points here", "Every note lists the pages that reference it, automatically."],
      ["People", "Mention someone and keep everything about them together."],
      ["Dates & calendar", "Anchor a thought to a moment; see your notes on a calendar."],
      ["Tags", "Colored labels that cut across folders to group by theme."],
      ["An outline as you go", "A live table of contents for navigating anything long."],
    ],
  },
  {
    chapter: "04 · order",
    title: "Structure that serves you",
    summary: "Shape the space, then reshape it when your thinking changes.",
    features: [
      ["Drag anything anywhere", "One tree of folders, notes, and files, rearranged by hand."],
      ["List, grid, or board", "See any folder three ways — including as a Kanban board."],
      ["Icons & colors", "Give the important places an identity you can spot instantly."],
      ["Several notes at once", "Side-by-side panels, sized to the shape of your work."],
      ["Nothing lost", "Deleted notes wait in the trash until you really mean it."],
    ],
  },
  {
    chapter: "05 · memory",
    title: "Make it stick",
    summary: "Ideas come back just before you'd have forgotten them.",
    features: [
      ["Flashcards from notes", "Turn a page into cards — or let the assistant do it for you."],
      ["Reviews, well timed", "A modern schedule that adapts to how well you actually recall."],
      ["Bring your Anki decks", "Years of cards import with their history intact."],
      ["Fill-in-the-blank & audio", "Test recall in context, and hear it for anything spoken."],
      ["Read aloud", "Have any note read to you in a natural voice."],
      ["What changed this week", "Quiet summaries of how the garden grew while you weren't looking."],
    ],
  },
  {
    chapter: "06 · together",
    title: "Some ideas only grow in conversation",
    summary: "Write the same page at the same time, from anywhere.",
    features: [
      ["Live co-editing", "Two people, one note, no stepping on each other."],
      ["See who's here", "Cursors and selections move as your collaborators work."],
      ["Works on bad wifi", "Edits reconcile when you reconnect. Nothing gets lost."],
      ["Share a charter", "Hand someone your way of working, not just your notes."],
    ],
  },
  {
    id: "publish",
    chapter: "07 · publishing",
    title: "Grow ideas in public",
    summary: "Any note can become a page on the open web, at your own address.",
    features: [
      ["Publish in a click", "Write once — the same note becomes the published page."],
      ["Your own domain", "Point a domain you own; the certificate is handled for you."],
      ["Page-building blocks", "Headers, pricing, testimonials — for pages that need to sell."],
      ["Light and dark, right", "Published pages look correct in either theme, on any device."],
      ["More than one site", "Keep the work garden and the personal one separate."],
    ],
  },
  {
    chapter: "08 · yours",
    title: "A second mind you actually own",
    summary: "If you can't take it with you, it was never yours.",
    features: [
      ["Your files, your storage", "Attachments can live in your own cloud account, not ours."],
      ["Walk away with everything", "Export to plain Markdown with your links and structure intact."],
      ["Your own AI account", "Use the models you already pay for. No rented intelligence."],
      ["Open source", "Read the code, run it yourself, see exactly what it does."],
    ],
  },
];

/* ─── Charters ──────────────────────────────────────────────────────── */

export const CHARTER_EXAMPLE: ReadonlyArray<{ step: ReactNodeText; chip: string; chipQuiet?: boolean }> = [
  { step: ["Research ", "[topic]"], chip: "GPT-4o" },
  { step: ["Summarize each finding"], chip: "Claude Opus 5" },
  { step: ["Save each as a new note"], chip: "[topic] · #", chipQuiet: true },
  { step: ["Find supporting evidence"], chip: "[skill]" },
];
/** [plain, coral?] — a step's text with an optional highlighted placeholder. */
type ReactNodeText = readonly [string, string?];

export const CHARTER_STEPS = [
  "Gather everything I wrote this week",
  "Pull out what's unfinished and what's changed",
  "Ask me the three questions I keep avoiding",
  "Write next week's page and link it back",
] as const;
