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

import { DG_BLOCK_PREFIX } from "@/lib/domain/content/markdown-fences";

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
  metadata?: unknown;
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
        // A handoff one chat's model wrote into another is stored as a user
        // turn. It is not the person, so its addresses aren't theirs.
        if ((message.metadata as { seededBy?: unknown } | undefined)?.seededBy) continue;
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

/**
 * Anything in text that a browser or mail client could fetch from elsewhere.
 * Looser than `addressesIn` on purpose: it runs over what a model is about to
 * WRITE, where a form nobody would type (`//host`, an entity for the colon, a
 * backslash, a block fence that carries its content as base64) still loads when
 * the note or message is opened.
 */
function fetchableIn(text: string): string[] {
  const found = new Set<string>();
  for (const source of [text, ...blockFencePayloads(text)]) {
    const decoded = source
      // Entities a markdown or HTML parser would turn back into URL characters.
      .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => fromCode(parseInt(hex, 16)))
      .replace(/&#(\d+);?/g, (_, dec) => fromCode(parseInt(dec, 10)))
      .replace(/&colon;/gi, ":")
      .replace(/&sol;/gi, "/")
      .replace(/&period;/gi, ".")
      .replace(/&bsol;/gi, "\\")
      .replace(/&(tab|newline);/gi, "\t");
    // "\" escapes a character for a markdown parser and is a "/" to a browser.
    scan(decoded.replace(/\\([!-/:-@[-`{-~])/g, "$1"), found);
    scan(decoded.replace(/\\/g, "/"), found);
  }
  return [...found];
}

function scan(text: string, found: Set<string>): void {
  // Browsers drop tabs and newlines inside an address.
  const plain = text.replace(/[\t\r\n]+(?=[^\s])/g, (run, offset: number, all: string) =>
    /(h|ht|htt|http|https|https?:\/?)$/i.test(all.slice(Math.max(0, offset - 7), offset)) ? "" : run,
  );
  for (const address of addressesIn(plain)) found.add(address);
  // "http:host" and "http:/host" are absolute to a browser too.
  for (const address of plain.match(/\bhttps?:(?!\/\/)[^\s<>"'`)\]]+/gi) ?? []) found.add(address);
  // Protocol-relative: "//host…" where an address would sit. The host needs no
  // dot: "//2130706433" and "//[::1]" are servers too.
  for (const match of plain.matchAll(/(?:^|[\s("'=<[{,])(\/\/(?:\[[0-9a-f:.]+\]|[^\s/?#"'<>()[\]{}`\\]+)[^\s<>"'`)\]]*)/gi)) {
    found.add(`https:${match[1]}`);
  }
}

/**
 * The text inside every ```dg-block fence (lib/domain/content/markdown-fences.ts),
 * decoded as leniently as the writer decodes it, with JSON's own escapes undone.
 */
function blockFencePayloads(text: string): string[] {
  const out: string[] = [];
  const [, ...segments] = text.split(DG_BLOCK_PREFIX);
  for (const segment of segments) {
    const body = segment.split(/```|~~~/)[0];
    const payload = body.slice(body.indexOf(":") + 1).replace(/[^A-Za-z0-9+/_=-]/g, "");
    if (!payload) continue;
    try {
      out.push(
        base64ToText(payload)
          .replace(/\\u([0-9a-f]{4})/gi, (_, hex) => fromCode(parseInt(hex, 16)))
          .replace(/\\\//g, "/"),
      );
    } catch {
      // Not decodable here is not decodable by the writer either.
    }
  }
  return out;
}

function base64ToText(payload: string): string {
  if (typeof Buffer !== "undefined") return Buffer.from(payload, "base64").toString("utf8");
  const binary = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

function fromCode(code: number): string {
  return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
}

/**
 * The web addresses in a tool's arguments that nobody gave. Walks every string,
 * so it doesn't matter whether the address sits in markdown, a block's
 * attributes or a row's cell.
 */
export function ungivenAddresses(value: unknown, book: AddressBook | undefined): string[] {
  const out = new Set<string>();
  const visit = (v: unknown, depth: number) => {
    if (typeof v === "string") {
      for (const address of fetchableIn(v)) {
        if (!book?.has(address)) out.add(address);
      }
    } else if (v && typeof v === "object") {
      // Too deep to read is not the same as clean.
      if (depth > 24) out.add("(nested too deeply to check)");
      else for (const child of Object.values(v as Record<string, unknown>)) visit(child, depth + 1);
    }
  };
  visit(value, 0);
  return [...out];
}
