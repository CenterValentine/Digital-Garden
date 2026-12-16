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
import { normalizeContentId, openLinkUrl, OPEN_LINK_PREFIX } from "@/lib/domain/content/open-link";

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

/** The capability refusal, worded so the agent names the grant to the user. */
export function needsCapability(cap: string, action: string): McpToolResult {
  return refuse(
    `This token cannot ${action}: it lacks the "${cap}" capability. Ask the user to mint a token with it on Settings → MCP, or to do this in the app.`,
    { missingCapability: cap }
  );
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

/**
 * Give a single-item result its launcher link: `openUrl` in structuredContent
 * (Claude Code shows only that channel) and one line of text (the Responses
 * API and 2025-era clients read only text). Errors, refusals, input requests
 * and non-UUID ids pass through untouched — a link to nothing is worse than none.
 */
export function withOpenUrl<R>(result: R, origin: string, rawId: unknown): R {
  if (!isPlainResult(result) || result.isError) return result;
  const id = normalizeContentId(rawId);
  if (!id || !origin) return result;
  const openUrl = openLinkUrl(origin, id);
  return {
    ...result,
    content: [...result.content, { type: "text", text: `${OPEN_URL_LABEL} ${openUrl}` }],
    structuredContent: { ...(result.structuredContent ?? {}), openUrl },
  } as R;
}

/**
 * Lists (search hits, tree entries) get ONE template instead of a URL per
 * entry: ~25 tokens a link times a hundred entries is the user's context spent
 * on nothing (principle 3). The model substitutes an entry's id for {id}.
 */
export function openUrlTemplate(origin: string): string {
  return `${origin.replace(/\/+$/, "")}${OPEN_LINK_PREFIX}{id}`;
}

export function withOpenUrlTemplate<R>(result: R, origin: string): R {
  if (!isPlainResult(result) || result.isError || !origin) return result;
  const template = openUrlTemplate(origin);
  return {
    ...result,
    content: [...result.content, { type: "text", text: `${OPEN_URL_LABEL} ${template} (put an item's id in place of {id})` }],
    structuredContent: { ...(result.structuredContent ?? {}), openUrlTemplate: template },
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
