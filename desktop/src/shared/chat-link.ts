/**
 * Which chat addresses the desktop shell will hand to the operating system.
 *
 * A COPY of lib/domain/chat-provenance/chat-url-pure.ts. `desktop/` is an isolated
 * package outside the web build, so it cannot import that file. The two are kept
 * identical by `pnpm chat-provenance:check`, which runs the same fixtures through
 * both copies (a share link, a wrong host, a port, a query, a non-UUID id...) and
 * fails if they ever disagree.
 *
 * The shell validates again even though the server and the page already did: the
 * page is remote content, and `web:open-external-url` deliberately refuses every
 * custom scheme. A chat link is the one custom-scheme address allowed through, and
 * only in these exact private-conversation forms (see the web copy for the rules).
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
