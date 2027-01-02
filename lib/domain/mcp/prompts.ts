import "server-only";

/**
 * MCP prompts (MCP-PLAN §3.3, MCP-DATABASE-REACH-PLAN §2.8): the user's
 * charters as pickable, compiled instruction sets, plus the issue-filing
 * prompt. `prompts/get` returns the RENDERED charter — progressive
 * disclosure is an in-engine optimisation; an external client gets the
 * compiled form, private content stripped by the charter renderer.
 */

import { listCharters } from "@/lib/domain/ai/charters/registry";
import { compileCharterForMcp } from "./charters";
import type { McpScope } from "./jurisdiction";

export interface CharterPrompt {
  id: string;
  title: string;
  description: string;
  phaseCount: number;
}

export async function listCharterPrompts(scope: McpScope): Promise<CharterPrompt[]> {
  const all = await listCharters(scope.userId);
  const out: CharterPrompt[] = [];
  for (const c of all) {
    if (!(await scope.nodeInScope(c.id))) continue;
    out.push({ id: c.id, title: c.title, description: c.description, phaseCount: c.phaseCount });
  }
  return out;
}

/**
 * The compiled charter — the same text `garden_read` returns by default
 * (./charters.ts): banner, standing rules, phases, manifest, preflight.
 */
export async function renderCharter(scope: McpScope, charterId: string): Promise<string | null> {
  return (await compileCharterForMcp(scope, charterId))?.text ?? null;
}

export const REPORT_ISSUE_PROMPT = `You are working in a Digital Garden through its MCP server. Something misbehaved: a tool returned an unexpected error twice with the same inputs, a result contradicted what you had just read, or a write worked but missed the user's intent. File it with garden_report_issue:
- kind "bug" (or "feature" when the write worked but missed the request), a title that names the tool and the symptom
- body: what you called (tool and input shape, never the user's content), what came back, what you expected, and the errorId if a result carried one
- area "mcp"
Then tell the user the issue number and continue with a safer path (append instead of replace, narrow instead of whole-table reads).`;
