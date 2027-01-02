/**
 * Result shapes every MCP tool shares (MCP-DATABASE-REACH-PLAN §8.3, §2.8).
 *
 * Every tool returns a `text` block (the Responses API and 2025-era clients
 * read only that) and, where there is a machine-readable shape, the same
 * facts under `structuredContent`. Refusals and internal errors are tool
 * results with `isError`, never thrown: a thrown error becomes a JSON-RPC
 * failure the model cannot reason about, while an error result carries the
 * reason and, for internal failures, a prefilled issue the agent can file
 * with `garden_report_issue` in one call.
 *
 * Pure: no server imports, so the gate can load it.
 */

import { estimateTokens } from "@/lib/domain/ai-context/tokens";
import {
  BROWSER_LINK_SUFFIX,
  DESKTOP_URL_SCHEME,
  browserOpenLinkUrl,
  desktopOpenLink,
  normalizeWorkspaceRef,
  normalizeContentId,
  openLinkUrl,
  OPEN_LINK_PREFIX,
} from "@/lib/domain/content/open-link";
import type { OpenInPreference } from "@/lib/domain/content/open-link-preferences";

export type McpContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string; _meta?: Record<string, unknown> };

export interface McpToolResult {
  content: McpContentBlock[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  [key: string]: unknown;
}

export function ok(text: string, structured?: Record<string, unknown>): McpToolResult {
  return {
    content: [{ type: "text", text }],
    ...(structured ? { structuredContent: structured } : {}),
  };
}

/** A refusal the model should relay, with the reason in plain words. */
export function refuse(reason: string, structured?: Record<string, unknown>): McpToolResult {
  return {
    content: [{ type: "text", text: reason }],
    structuredContent: { refused: true, reason, ...(structured ?? {}) },
    isError: true,
  };
}

/**
 * The capability refusal, worded so the agent names the grant to the user.
 *
 * How a grant changes depends on how the token was issued (`issuedVia`): a token the user
 * minted on Settings → MCP is replaced by minting another, but a connection approved through
 * OAuth keeps what it was approved for until the user reconnects it (#329). Refreshing the
 * tool list only re-discovers actions; it never adds a grant. Anything that is not OAuth keeps
 * the mint-a-token wording.
 */
export function needsCapability(cap: string, action: string, issuedVia?: string): McpToolResult {
  const recovery =
    issuedVia === "oauth"
      ? `This connection was approved through OAuth, so its access changes when the user reconnects it from their MCP client and approves "${cap}"; refreshing the tool list does not add access. Or ask the user to do this in the app.`
      : "Ask the user to mint a token with it on Settings → MCP, or to do this in the app.";
  return refuse(`This token cannot ${action}: it lacks the "${cap}" capability. ${recovery}`, { missingCapability: cap });
}

/**
 * An internal failure. `reportable` plus a prefilled issue body (tool,
 * input shape, error id — never content) make filing one call.
 */
export function internalError(tool: string, error: unknown, inputShape: string[]): McpToolResult {
  const id = `mcp-${Date.now().toString(36)}`;
  const message = error instanceof Error ? error.message : String(error);
  return {
    content: [
      {
        type: "text",
        text: `${tool} failed with an internal error (${id}). Nothing may have changed. If it happens again with the same inputs, file it with garden_report_issue.`,
      },
    ],
    structuredContent: {
      error: true,
      errorId: id,
      reportable: true,
      issue: {
        kind: "bug",
        title: `MCP ${tool} failed: ${message.slice(0, 80)}`,
        body: `Tool: ${tool}\nError id: ${id}\nInput keys: ${inputShape.join(", ")}\nMessage: ${message.slice(0, 400)}`,
      },
    },
    isError: true,
  };
}

/** Rough token count of a result's text, for the per-call cap. */
export function tokensOf(text: string): number {
  return estimateTokens(text);
}

/**
 * Cut text at a token cap on a line boundary, telling the model what to do
 * next. Used by reads that have no cursor of their own.
 */
export function capText(text: string, cap: number, next: string): { text: string; truncated: boolean } {
  if (tokensOf(text) <= cap) return { text, truncated: false };
  const lines = text.split("\n");
  const kept: string[] = [];
  let used = 0;
  for (const line of lines) {
    const t = tokensOf(line) + 1;
    if (used + t > cap) break;
    kept.push(line);
    used += t;
  }
  return { text: `${kept.join("\n")}\n\n[Cut at the token cap. ${next}]`, truncated: true };
}

// ── Open links (MCP-APPS-PLAN §1.3) ─────────────────────────────────────────

/** The text line every linked result ends with; models copy it as written. */
export const OPEN_URL_LABEL = "Open in the garden:";

function isPlainResult(result: unknown): result is McpToolResult {
  return !!result && typeof result === "object" && Array.isArray((result as McpToolResult).content);
}

/** The three ways a garden link can open an item. */
export type OpenLinkKind = "desktop" | "browser" | "launcher";

export interface OpenLinkSet {
  /** Every way to open it, whichever the person prefers. */
  urls: Record<OpenLinkKind, string>;
  /** The one the person's "Open garden links in" setting picks. */
  primary: OpenLinkKind;
  /** The text line: the person's choice first, the other way named beside it. */
  line: string;
}

/**
 * The links for ONE place the garden can be opened, ordered by the person's saved
 * "Open garden links in" (Settings → Links & Desktop):
 *
 *   desktop   `digitalgarden://open/<id>` first: no browser tab on the way. The
 *             browser link rides beside it for a machine without the app, a phone,
 *             or a chat that won't make a custom scheme clickable.
 *   browser   `/open/<id>/web` first, the app link beside it.
 *   ask       the launcher (`/open/<id>`) first, which asks; both direct links
 *             are named after it.
 *
 * The model sees all of them, so it can present the other one on purpose: the
 * saved choice is the default, not a lock.
 *
 * `idPart` is a real id for an item and `{id}` for a list's template, so the line
 * has ONE shape either way.
 */
function openLinkSet(origin: string, idPart: string, openIn: OpenInPreference, suffix = "", workspace: string | null = null): OpenLinkSet {
  const real = normalizeContentId(idPart);
  const base = origin.replace(/\/+$/, "");
  const urls: Record<OpenLinkKind, string> = real
    ? { desktop: desktopOpenLink(real, workspace), browser: browserOpenLinkUrl(origin, real, workspace), launcher: openLinkUrl(origin, real, workspace) }
    : {
        desktop: `${DESKTOP_URL_SCHEME}://open/${idPart}`,
        browser: `${base}${OPEN_LINK_PREFIX}${idPart}${BROWSER_LINK_SUFFIX}`,
        launcher: `${base}${OPEN_LINK_PREFIX}${idPart}`,
      };
  const tail = suffix ? ` ${suffix}` : "";
  if (openIn === "desktop") {
    return {
      urls,
      primary: "desktop",
      line: `${OPEN_URL_LABEL} ${urls.desktop} (desktop app). In a browser instead: ${urls.browser}${tail}`,
    };
  }
  if (openIn === "browser") {
    return {
      urls,
      primary: "browser",
      line: `${OPEN_URL_LABEL} ${urls.browser} (browser). In the desktop app instead: ${urls.desktop}${tail}`,
    };
  }
  return {
    urls,
    primary: "launcher",
    line: `${OPEN_URL_LABEL} ${urls.launcher} (asks the user: app or browser). Directly: desktop app ${urls.desktop}, browser ${urls.browser}${tail}`,
  };
}

/**
 * Give a single-item result its link: `openUrl` (the person's choice) and
 * `openUrls` (all three) in structuredContent (Claude Code shows only that
 * channel) and one line of text (the Responses API and 2025-era clients read
 * only text). Errors, refusals, input requests and non-UUID ids pass through
 * untouched — a link to nothing is worse than none.
 */
export function withOpenUrl<R>(result: R, origin: string, rawId: unknown, openIn: OpenInPreference): R {
  if (!isPlainResult(result) || result.isError) return result;
  const id = normalizeContentId(rawId);
  if (!id || !origin) return result;
  const set = openLinkSet(origin, id, openIn, "", linkedWorkspaceRef(result));
  return {
    ...result,
    content: [...result.content, { type: "text", text: set.line }],
    structuredContent: { ...(result.structuredContent ?? {}), openUrl: set.urls[set.primary], openUrls: set.urls },
  } as R;
}

/**
 * The workspace a result's link should open in: only what the tool itself put in
 * its result (`garden_open` resolves and validates the model's `workspaceId`
 * before it says so), never an argument the model typed.
 */
export function linkedWorkspaceRef(result: unknown): string | null {
  const s = isPlainResult(result) ? result.structuredContent ?? {} : {};
  return normalizeWorkspaceRef(s.workspaceId);
}

/**
 * Lists (search hits, tree entries) get ONE template per way instead of a URL
 * per entry: ~25 tokens a link times a hundred entries is the user's context
 * spent on nothing (principle 3). The model substitutes an entry's id for {id}.
 */
export function openUrlTemplate(origin: string): string {
  return `${origin.replace(/\/+$/, "")}${OPEN_LINK_PREFIX}{id}`;
}

export function withOpenUrlTemplate<R>(result: R, origin: string, openIn: OpenInPreference): R {
  if (!isPlainResult(result) || result.isError || !origin) return result;
  const set = openLinkSet(origin, "{id}", openIn, "(put an item's id in place of {id})");
  return {
    ...result,
    content: [...result.content, { type: "text", text: set.line }],
    structuredContent: {
      ...(result.structuredContent ?? {}),
      openUrlTemplate: set.urls[set.primary],
      openUrlTemplates: set.urls,
    },
  } as R;
}

/**
 * Which item a single-item result is about. The result's own ids win (a
 * created note's id exists only there; a database named by title is resolved
 * there), then the input's. Only UUIDs count.
 */
export function linkedItemId(args: unknown, result: unknown): string | null {
  const s = isPlainResult(result) ? result.structuredContent ?? {} : {};
  const a = (args && typeof args === "object" ? args : {}) as Record<string, unknown>;
  for (const v of [s.id, s.noteId, s.database, a.id, a.noteId, a.database]) {
    const id = normalizeContentId(v);
    if (id) return id;
  }
  return null;
}
