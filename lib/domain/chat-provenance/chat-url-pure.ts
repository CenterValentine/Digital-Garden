/**
 * Which chat addresses the garden will store and open (CHAT-PROVENANCE-PLAN,
 * "Opening the chat").
 *
 * An ALLOWLIST of private conversation forms, so a share URL fails by being
 * absent rather than by being on a block list: `chatgpt.com/share/…` and
 * `claude.ai/share/…` are public pages, the opposite of what this link is for,
 * and any form not listed here (a different host, a port, a query, credentials,
 * an extra path segment, an id that is not a UUID) is refused the same way.
 *
 * One function decides, for three callers: the server before it hands a link to
 * the browser, the chip before it renders one, and (a copy, because `desktop/`
 * is an isolated package) the desktop shell before it hands one to the OS. The
 * gate runs the same fixtures through both copies.
 *
 * Only forms checked against the real apps are listed. Gemini and Copilot are
 * left out until their private-conversation addresses are confirmed: a wrong
 * guess here would either refuse good links or open the wrong thing.
 */

export type ChatUrlVendor = "codex" | "claude" | "chatgpt";

export interface ChatUrlInfo {
  vendor: ChatUrlVendor;
  /** "app" opens a desktop app through its URL scheme; "web" is an https page. */
  kind: "app" | "web";
  /** The address in its canonical form: what to store and what to open. */
  href: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LENGTH = 200;

export function classifyChatUrl(raw: unknown): ChatUrlInfo | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port || url.search || url.hash) return null;

  const { protocol, hostname, pathname } = url;

  // codex://threads/<uuid>: what the Codex desktop app registers and ⌘⌥L copies.
  if (protocol === "codex:" && hostname === "threads") {
    const id = pathname.slice(1);
    return UUID.test(id) ? { vendor: "codex", kind: "app", href: url.href } : null;
  }

  // claude://claude.ai/chat/<uuid>, and the https page of the same chat.
  if ((protocol === "claude:" || protocol === "https:") && hostname === "claude.ai") {
    const match = /^\/chat\/([^/]+)$/.exec(pathname);
    return match && UUID.test(match[1]) ? { vendor: "claude", kind: protocol === "claude:" ? "app" : "web", href: url.href } : null;
  }

  // chatgpt.com/c/<uuid> (and the older chat.openai.com host).
  if (protocol === "https:" && (hostname === "chatgpt.com" || hostname === "chat.openai.com")) {
    const match = /^\/c\/([^/]+)$/.exec(pathname);
    return match && UUID.test(match[1]) ? { vendor: "chatgpt", kind: "web", href: url.href } : null;
  }

  return null;
}

/** The address if it is an allowed private conversation form, else null. */
export function allowedChatUrl(raw: unknown): string | null {
  return classifyChatUrl(raw)?.href ?? null;
}

const ANY_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** The conversation id inside an ALLOWED address (lower-cased), or null. Every allowed form carries exactly one. */
export function chatIdOfUrl(raw: unknown): string | null {
  const href = allowedChatUrl(raw);
  const id = href ? ANY_UUID.exec(href)?.[0] : undefined;
  return id ? id.toLowerCase() : null;
}

/**
 * Why an address was refused, in words for the person who pasted it. Null when
 * it is allowed, or when there is nothing to judge yet (an empty box).
 */
export function describeRefusal(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (text.length === 0 || classifyChatUrl(text)) return null;
  if (/^https:\/\/(?:chatgpt\.com|chat\.openai\.com|claude\.ai)\/share\//i.test(text)) {
    return "That is a share link, and share links are public. Copy the chat's own link instead.";
  }
  return "That is not a chat link the garden can open. Use a Codex, Claude or ChatGPT chat address.";
}
