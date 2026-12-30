/**
 * What may leave the garden without a yes.
 *
 * A model that has read text someone else wrote (a web page, a customer's
 * message) can be told to put private content into a web address. An address is
 * a way out: drawing an image requests it, and so does reading a page. Neither
 * used to ask.
 *
 * The rule is about where an address came from, not what it looks like. One the
 * person typed, or a search returned, existed before the model wrote anything.
 * One the model composed may carry anything.
 *
 * Pure and client-safe: the chat route, the chat engine and the message
 * renderer all use it.
 */

/** A base that resolves relative addresses and can never be a real host. */
const APP_BASE = "https://app.invalid";

/**
 * True when drawing this image asks no other server for anything, and asks our
 * own only for content or a static file. A GET to any other `/api/` route could
 * do something, so those are not images.
 */
export function isLocalResource(src: string, appOrigin?: string): boolean {
  const value = src.trim();
  if (!value) return false;
  let url: URL;
  try {
    // URL resolution, not a prefix test: browsers read "\\host" and " //host"
    // as another server, and this reads them the same way.
    url = new URL(value, APP_BASE);
  } catch {
    return false;
  }
  if (url.protocol === "data:" || url.protocol === "blob:") return true;
  const ours = url.origin === APP_BASE || (!!appOrigin && url.origin === appOrigin);
  if (!ours) return false;
  return !url.pathname.startsWith("/api/") || url.pathname.startsWith("/api/content/");
}

/** The comparable form of a web address, or undefined if it isn't one. */
export function canonicalAddress(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/** Web addresses written in prose, without the punctuation that ends a sentence. */
export function addressesIn(text: string): string[] {
  const found: string[] = [];
  for (const match of text.match(/https?:\/\/[^\s<>"'`]+/gi) ?? []) {
    let candidate = match.replace(/[.,;:!?*_~]+$/, "");
    // "(see https://x.org/a)" ends with the sentence's bracket, not the URL's.
    while (/[)\]}]$/.test(candidate) && !balanced(candidate)) {
      candidate = candidate.slice(0, -1).replace(/[.,;:!?*_~]+$/, "");
    }
    found.push(candidate);
  }
  return found;
}

function balanced(text: string): boolean {
  const count = (ch: string) => text.split(ch).length - 1;
  return (
    count(")") <= count("(") && count("]") <= count("[") && count("}") <= count("{")
  );
}

export interface AddressBook {
  /** True when this address may be requested without asking. */
  has(raw: string): boolean;
  /** Record an address that arrived from a search or an already-approved read. */
  add(raw: string): void;
}

/** Tools whose finished call proves its `url` was allowed to be requested. */
const PAGE_READERS = new Set([
  "tool-read_page",
  "tool-read_page_in_browser",
  "tool-open_tab_and_read",
]);

interface MessageLike {
  role?: unknown;
  parts?: unknown;
}

/**
 * The addresses a conversation has earned: the ones the person wrote, the ones
 * a web search returned, and the pages already read. Nothing the model wrote,
 * and nothing read out of the garden, which the model can write to.
 */
export function createAddressBook(messages: readonly unknown[]): AddressBook {
  const known = new Set<string>();
  const add = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const address = canonicalAddress(raw);
    if (address) known.add(address);
  };

  for (const message of messages as readonly MessageLike[]) {
    if (!message || !Array.isArray(message.parts)) continue;
    for (const part of message.parts as ReadonlyArray<Record<string, unknown>>) {
      if (!part || typeof part.type !== "string") continue;
      if (message.role === "user") {
        if (part.type === "text" && typeof part.text === "string") {
          addressesIn(part.text).forEach(add);
        }
        continue;
      }
      if (message.role !== "assistant") continue;
      // A provider's own web search cites its sources this way.
      if (part.type === "source-url") add(part.url);
      if (part.state !== "output-available") continue;
      if (PAGE_READERS.has(part.type)) {
        add((part.input as { url?: unknown } | undefined)?.url);
      }
      if (part.type === "tool-search_web") {
        const results = (part.output as { untrustedWebResults?: unknown } | undefined)
          ?.untrustedWebResults;
        if (Array.isArray(results)) {
          for (const result of results) add((result as { url?: unknown })?.url);
        }
      }
    }
  }

  return {
    has: (raw) => {
      const address = canonicalAddress(raw);
      return !!address && known.has(address);
    },
    add,
  };
}

/** What a browser read is told when it names an address nobody gave. */
export const UNGIVEN_ADDRESS_REFUSAL =
  "Not opened: that address didn't come from the person or from a web search, so it can't be opened in their browser without asking. " +
  "Use read_page, which shows them the address first, or ask them to send it.";
