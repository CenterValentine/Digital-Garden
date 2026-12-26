import { classifyChatUrl } from "./chat-url-pure";
import type { ChatVendor } from "./identity-pure";

/**
 * What the chip, the toolbar popover and the Details view say about a note's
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

export const VENDOR_NAME: Record<ChatVendor, string> = {
  codex: "Codex",
  claude: "Claude",
  chatgpt: "ChatGPT",
  other: "an AI",
};

/** What each app calls one conversation. */
export const VENDOR_NOUN: Record<ChatVendor, string> = { codex: "thread", claude: "chat", chatgpt: "chat", other: "chat" };

/** 24x24 stroke paths for the vendor marks. The same marks the AI-presence chip should adopt. */
export const VENDOR_MARK_PATH: Record<ChatVendor, string> = {
  claude: "M12 3v6M12 15v6M3 12h6M15 12h6M5.6 5.6l4.2 4.2M14.2 14.2l4.2 4.2M18.4 5.6l-4.2 4.2M9.8 14.2l-4.2 4.2",
  codex: "m8 8-4 4 4 4M13 16h6",
  chatgpt: "M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9zM14.5 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z",
  other: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z",
};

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

export interface ChipView {
  /** The leading chat's row, so "Clear" removes that one. */
  id: string;
  vendor: ChatVendor;
  name: string;
  state: ChipState;
  /** An allowed private-conversation address, or null. Re-checked here, not trusted. */
  url: string | null;
  when: When;
  /** The visible words at full width: "Back to Codex thread" or "Written by Claude". */
  label: string;
  /** Never shortened, whatever the chip shows: this is what a screen reader hears. */
  accessibleName: string;
  /** How many other chats this note has beyond the one the chip leads with. */
  others: number;
}

const byNewest = (a: ChatLinkRow, b: ChatLinkRow): number => (a.lastAt < b.lastAt ? 1 : a.lastAt > b.lastAt ? -1 : 0);

/**
 * The chip leads with the chat that wrote the note most recently: that is the
 * conversation the person is most likely to want back. The others are in Details.
 */
export function chipViewOf(rows: readonly ChatLinkRow[], options: WhenOptions = {}): ChipView | null {
  if (rows.length === 0) return null;
  const sorted = [...rows].sort(byNewest);
  const lead = sorted[0];
  const name = VENDOR_NAME[lead.vendor];
  const url = classifyChatUrl(lead.url)?.href ?? null;
  const when = formatWhen(lead.lastAt, options);
  const state: ChipState = url ? "link" : "written";
  const label = url ? `Back to ${name} ${VENDOR_NOUN[lead.vendor]}` : `Written by ${name}`;
  const accessibleName = url
    ? `${label}${when.spoken ? `, written ${when.spoken}` : ""}`
    : `${label}${when.spoken ? `, ${when.spoken}` : ""}`;
  return { id: lead.id, vendor: lead.vendor, name, state, url, when, label, accessibleName, others: sorted.length - 1 };
}

export interface DetailRow {
  id: string;
  vendor: ChatVendor;
  name: string;
  /** "Thread" or "Chat". */
  noun: string;
  url: string | null;
  /** Where Open would go: "the Codex app", "claude.ai", or null with no link. */
  opensIn: string | null;
  connection: string | null;
  first: When;
  last: When;
}

export function detailRowsOf(rows: readonly ChatLinkRow[], options: WhenOptions = {}): DetailRow[] {
  return [...rows].sort(byNewest).map((row) => {
    const info = classifyChatUrl(row.url);
    const name = VENDOR_NAME[row.vendor];
    return {
      id: row.id,
      vendor: row.vendor,
      name,
      noun: VENDOR_NOUN[row.vendor][0].toUpperCase() + VENDOR_NOUN[row.vendor].slice(1),
      url: info?.href ?? null,
      opensIn: info ? (info.kind === "app" ? `the ${name} app` : new URL(info.href).hostname) : null,
      connection: row.clientName,
      first: formatWhen(row.firstAt, options),
      last: formatWhen(row.lastAt, options),
    };
  });
}
