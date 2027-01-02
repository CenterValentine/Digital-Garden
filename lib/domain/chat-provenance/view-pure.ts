import { classifyChatUrl } from "./chat-url-pure";
import type { ChatVendor } from "./identity-pure";

/**
 * What the chip, the toolbar popover, Links and the Details view say about a note's
 * chats (CHAT-PROVENANCE-PLAN, "Where it shows"). Pure, so the gate can pin the
 * wording and the rules: which chat leads, when a link counts as a link, and
 * that an address is re-checked here even though the server already checked it.
 */

/** A stored chat, as the owner-only endpoint sends it. The hash key never leaves the server. */
export interface ChatLinkRow {
  id: string;
  vendor: ChatVendor;
  url: string | null;
  /** The token's display name: a label for "which connection", never an identifier. */
  clientName: string | null;
  source: string;
  firstAt: string;
  lastAt: string;
}

/** The `source` of a chat that showed the item and changed nothing. Every other source is a claim on it. */
export const OPEN_SOURCE = "mcp-open";

/**
 * The product a person knows the chat by, which is what the mark and the words
 * use. `vendor` stays what the client's own fields proved (it is part of the
 * stored key and picks the app to bring forward).
 */
export type ChatBrand = ChatVendor | "gemini";

const NAMED_BRAND: ReadonlyArray<[RegExp, ChatBrand]> = [
  [/\bchatgpt\b/i, "chatgpt"],
  [/\bclaude\b/i, "claude"],
  [/\bgemini\b/i, "gemini"],
  [/\bcodex\b/i, "codex"],
];

/**
 * The connection's name decides in two cases only. The ChatGPT desktop app is the
 * Codex app (one app, two names) and sends Codex's fields, so a connection called
 * ChatGPT is ChatGPT there. And an app we do not recognise may be named by its
 * connection, which is the only way a Gemini connection is known today.
 */
export function brandOf(row: { vendor: ChatVendor; clientName: string | null }): ChatBrand {
  const named = NAMED_BRAND.find(([pattern]) => pattern.test(row.clientName ?? ""))?.[1];
  if (row.vendor === "codex") return named === "chatgpt" ? "chatgpt" : "codex";
  if (row.vendor === "other") return named ?? "other";
  return row.vendor;
}

export const BRAND_NAME: Record<ChatBrand, string> = {
  codex: "Codex",
  claude: "Claude",
  chatgpt: "ChatGPT",
  gemini: "Gemini",
  other: "an AI",
};

/** What each app calls one conversation. */
const nounOf = (brand: ChatBrand): string => (brand === "codex" ? "thread" : "chat");

export interface WhenOptions {
  locale?: string;
  timeZone?: string;
  now?: Date;
}

export interface When {
  /** "Dec 17, 2:14 pm" (the year is added when it is not this one). */
  short: string;
  /** "Dec 17 at 2:14 pm", for a screen reader. */
  spoken: string;
}

export function formatWhen(iso: string, options: WhenOptions = {}): When {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { short: "", spoken: "" };
  const { locale, timeZone, now = new Date() } = options;
  const year = (d: Date): string => new Intl.DateTimeFormat("en-US", { year: "numeric", timeZone }).format(d);
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...(year(date) === year(now) ? {} : { year: "numeric" }), timeZone }).format(date);
  // Newer ICU puts a narrow no-break space before AM/PM; a plain space keeps the wording identical on every Node and browser.
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone })
    .format(date)
    .replace(/[\u202f\u00a0]/g, " ")
    .replace(/\b(AM|PM)\b/, (m) => m.toLowerCase());
  return { short: `${day}, ${time}`, spoken: `${day} at ${time}` };
}

export type ChipState = "link" | "written";

/** "author": the chat wrote, started or was linked to the item. "open": it only had the item open. */
export type ChatRole = "author" | "open";

const roleOf = (row: ChatLinkRow): ChatRole => (row.source === OPEN_SOURCE ? "open" : "author");

export interface ChipView {
  /** The leading chat's row, so "Clear" removes that one. */
  id: string;
  vendor: ChatVendor;
  brand: ChatBrand;
  name: string;
  /** "thread" or "chat". */
  noun: string;
  role: ChatRole;
  state: ChipState;
  /** An allowed private-conversation address, or null. Re-checked here, not trusted. */
  url: string | null;
  when: When;
  /** The words before the name when the chip makes a statement: "Written by", "Started in", "Last used in". */
  prefix: string;
  /** The visible words at full width: "Back to Codex thread", "Written by Claude" or "Last used in ChatGPT". */
  label: string;
  /** Never shortened, whatever the chip shows: this is what a screen reader hears. */
  accessibleName: string;
  /** How many other chats this item has beyond the one the chip leads with. */
  others: number;
}

const byNewest = (a: ChatLinkRow, b: ChatLinkRow): number => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0);

/**
 * There is one chip. It leads with the chat that wrote or started the item most
 * recently, because that is the conversation the person is most likely to want
 * back. Only when no chat can claim the item does it lead with the last chat that
 * had it open, and then it says so and is drawn quieter. The others are in Links.
 */
export function chipViewOf(rows: readonly ChatLinkRow[], options: WhenOptions = {}): ChipView | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort(byNewest);
  const lead = sorted.find((row) => roleOf(row) === "author") ?? sorted[0];
  const role = roleOf(lead);
  const brand = brandOf(lead);
  const name = BRAND_NAME[brand];
  const noun = nounOf(brand);
  const url = classifyChatUrl(lead.url)?.href ?? null;
  const started = lead.source === "mcp-start";
  const when = formatWhen(started ? lead.firstAt : lead.lastAt, options);
  const state: ChipState = url ? "link" : "written";
  const prefix = role === "open" ? "Last used in" : started ? "Started in" : lead.source === "paste" ? "Linked to" : "Written by";
  const label = url && role === "author" ? `Back to ${name} ${noun}` : `${prefix} ${name}`;
  const verb = started ? "started" : lead.source === "paste" ? "linked" : "written";
  const spoken = when.spoken ? `, ${url && role === "author" ? `${verb} ` : ""}${when.spoken}` : "";
  const accessibleName = `${label}${spoken}${url && role === "open" ? `, opens that ${noun}` : ""}`;
  return { id: lead.id, vendor: lead.vendor, brand, name, noun, role, state, url, when, prefix, label, accessibleName, others: sorted.length - 1 };
}

export interface DetailRow {
  id: string;
  vendor: ChatVendor;
  brand: ChatBrand;
  name: string;
  /** "Thread" or "Chat". */
  noun: string;
  url: string | null;
  /** Where Open would go: "the Codex app", "claude.ai", or null with no link. */
  opensIn: string | null;
  connection: string | null;
  /** What `first` is the time of: "First written", "Started" or "Linked". */
  firstLabel: string;
  first: When;
  last: When;
}

/** The chats that can claim the item, for the "Written by" view. Chats that only had it open are in Links. */
export function detailRowsOf(rows: readonly ChatLinkRow[], options: WhenOptions = {}): DetailRow[] {
  return rows
    .filter((row) => roleOf(row) === "author")
    .sort(byNewest)
    .map((row) => {
      const info = classifyChatUrl(row.url);
      const brand = brandOf(row);
      const name = BRAND_NAME[brand];
      const noun = nounOf(brand);
      return {
        id: row.id,
        vendor: row.vendor,
        brand,
        name,
        noun: noun[0].toUpperCase() + noun.slice(1),
        url: info?.href ?? null,
        opensIn: info ? (info.kind === "app" ? `the ${name} app` : new URL(info.href).hostname) : null,
        connection: row.clientName,
        firstLabel: row.source === "mcp-start" ? "Started" : row.source === "paste" ? "Linked" : "First written",
        first: formatWhen(row.firstAt, options),
        last: formatWhen(row.lastAt, options),
      };
    });
}

export interface LinkedChat {
  id: string;
  vendor: ChatVendor;
  brand: ChatBrand;
  /** "ChatGPT chat", "Codex thread". */
  title: string;
  name: string;
  url: string | null;
  /** What the chat did: "Wrote in this", "Started this", "Had this open", "Linked by you". */
  did: string;
  when: When;
}

const DID: Record<string, string> = { "mcp-write": "Wrote in this", "mcp-start": "Started this", [OPEN_SOURCE]: "Had this open" };

/** Every chat this item has been in, newest first, for the Links view. */
export function linkedChatsOf(rows: readonly ChatLinkRow[], options: WhenOptions = {}): LinkedChat[] {
  return [...rows].sort(byNewest).map((row) => {
    const brand = brandOf(row);
    const name = BRAND_NAME[brand];
    return {
      id: row.id,
      vendor: row.vendor,
      brand,
      title: brand === "other" ? "AI chat" : `${name} ${nounOf(brand)}`,
      name,
      url: classifyChatUrl(row.url)?.href ?? null,
      did: DID[row.source] ?? "Linked by you",
      when: formatWhen(row.source === "mcp-start" ? row.firstAt : row.lastAt, options),
    };
  });
}
