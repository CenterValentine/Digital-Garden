/**
 * What the browser gives a page for WebMCP (MCP-APPS-PLAN §7).
 *
 * `navigator.modelContext` is an early browser feature (Chrome origin trial,
 * not yet shipped everywhere), so nothing here may assume it exists: this file
 * holds the minimal shapes the garden uses and the one function that finds the
 * object. It is tiny on purpose — the heavy module that registers the tools is
 * loaded only after this finds something, so a browser without WebMCP downloads
 * none of it.
 */

/** A tool result the way a page agent reads it: text blocks, plus an error flag. */
export interface WebMcpToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface WebMcpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
  execute: (input: Record<string, unknown>) => Promise<WebMcpToolResult>;
}

/** The part of `ModelContext` the garden uses. Anything else is ignored. */
export interface ModelContextLike {
  registerTool: (tool: WebMcpTool, options?: { signal?: AbortSignal }) => unknown;
  unregisterTool?: (name: string) => void;
}

/** The objects a page might hold a model context on (a real window, or a test's fake). */
export interface ModelContextHost {
  navigator?: object;
  document?: object;
}

/** `modelContext` on an object, if it has one. (`Navigator` has no such property in the DOM typings yet.) */
function modelContextOf(holder: object | undefined): unknown {
  return (holder as { modelContext?: unknown } | undefined)?.modelContext;
}

function isModelContext(value: unknown): value is ModelContextLike {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { registerTool?: unknown }).registerTool === "function"
  );
}

/**
 * The page's model context, or null when this browser has none.
 *
 * Both homes are checked because the proposal moved: `navigator.modelContext`
 * is the spec'd name, and early builds exposed it on `document`.
 */
export function findModelContext(host: ModelContextHost): ModelContextLike | null {
  const found = modelContextOf(host.navigator) ?? modelContextOf(host.document);
  return isModelContext(found) ? found : null;
}
