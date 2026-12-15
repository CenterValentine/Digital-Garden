import "server-only";

/**
 * n8n Flow tools (N8N-FOR-USERS-PLAN §0 step 6). Thin: scope + shape here,
 * everything n8n in `extensions/workflows/server/engines/n8n/flow-edit.ts`,
 * which always acts with the flow owner's OWN n8n key (`n8nAuthFor`).
 */

import { prisma } from "@/lib/database/client";
import { N8nAccountError } from "@/extensions/workflows/server/n8n-access/account";
import { createNativeN8nFlow } from "@/extensions/workflows/server/engines/n8n/native";
import {
  editN8nFlow,
  isN8nOffline,
  listN8nFlowRuns,
  loadN8nFlow,
  n8nAccountRefusal,
  type LoadedFlow,
} from "@/extensions/workflows/server/engines/n8n/flow-edit";
import { fromFlatOp, outlineWorkflow, type N8nEditableWorkflow } from "@/extensions/workflows/server/engines/n8n/edit-ops";
import { listReceivedShares, readShare } from "@/extensions/workflows/server/n8n-share/service";
import { outlineSharedFlow } from "@/extensions/workflows/server/n8n-share/projection";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, tokensOf, type McpToolResult } from "../results";

/** Past this, a whole-workflow read returns the outline and asks for nodes by name. */
const FULL_READ_TOKEN_CAP = 12_000;

const NOT_IN_REACH = "That flow isn't in this token's reach (or doesn't exist).";

/**
 * The workflow server is expected to be unreachable at times (owner,
 * 2026-12-13). The user is told only to contact the admin: nothing about the
 * home server, its power state or hosting (owner: "mask the server shut off
 * with something more generic"). Logs keep the specific reason.
 */
export const N8N_OFFLINE_MESSAGE =
  "n8n Flows aren't available right now, so nothing was read or changed. Tell the user to contact garden support, then try again later. Don't retry until the user says to.";

async function guarded(tool: string, input: object, fn: () => Promise<McpToolResult>): Promise<McpToolResult> {
  try {
    return await fn();
  } catch (error) {
    if (isN8nOffline(error)) return refuse(N8N_OFFLINE_MESSAGE, { unavailable: true });
    if (error instanceof N8nAccountError) return refuse(n8nAccountRefusal(error));
    return internalError(tool, error, Object.keys(input));
  }
}

function wiringNote(flow: LoadedFlow): string {
  const trigger = flow.meta.webhookPath
    ? flow.workflow.nodes.find((n) => (n.parameters as Record<string, unknown> | undefined)?.path === flow.meta.webhookPath)
    : undefined;
  const lines: string[] = [];
  if (trigger) lines.push(`The garden's Run starts this flow through the Webhook node "${trigger.name}" — keep it and its path (renaming is fine).`);
  if (flow.meta.credentialId) lines.push('Runs report back to the garden through HTTP Request nodes using the "DG Callback" credential (see the starter nodes); keep one that finishes the run.');
  if (flow.meta.mode !== "native") lines.push("This flow is compiled from the garden's builder: read-only here — edit it in the builder.");
  return lines.join("\n");
}

function workflowJson(wf: N8nEditableWorkflow, names?: string[]): N8nEditableWorkflow {
  if (!names?.length) return wf;
  const want = new Set(names);
  return { ...wf, nodes: wf.nodes.filter((n) => want.has(n.name)) };
}

export function n8nRead(scope: McpScope, input: { flowId: string; nodes?: string[]; outline?: boolean }): Promise<McpToolResult> {
  return guarded("garden_n8n_read", input, async () => {
    if (!(await scope.nodeInScope(input.flowId))) return refuse(NOT_IN_REACH);
    const loaded = await loadN8nFlow(scope.userId, input.flowId);
    if (loaded.refusal || !loaded.value) return refuse(loaded.refusal ?? NOT_IN_REACH);
    const flow = loaded.value;

    const header = [
      `# ${flow.title} — n8n Flow`,
      `version ${flow.version} · ${flow.active ? "active (live: edits take effect at once)" : "inactive"}${flow.updatedAt ? ` · saved ${flow.updatedAt}` : ""}`,
      wiringNote(flow),
    ].filter(Boolean).join("\n");
    const outline = outlineWorkflow(flow.workflow);
    const structured: Record<string, unknown> = { flowId: flow.contentId, title: flow.title, version: flow.version, active: flow.active, editable: flow.meta.mode === "native" };

    const missing = (input.nodes ?? []).filter((n) => !flow.workflow.nodes.some((node) => node.name === n));
    const json = JSON.stringify(workflowJson(flow.workflow, input.nodes), null, 1);
    const fits = tokensOf(json) <= FULL_READ_TOKEN_CAP;
    if (input.outline || !fits) {
      structured.outline = outline;
      const why = input.outline ? "" : `\n\n[The workflow is too large to return whole. Pass nodes: [names] for the nodes you need.]`;
      return ok(`${header}\n\n${outline}${why}`, structured);
    }
    structured.workflow = JSON.parse(json) as unknown;
    if (missing.length) structured.missingNodes = missing;
    return ok(
      `${header}\n\n${outline}${missing.length ? `\n\nNo node named: ${missing.join(", ")}.` : ""}\n\n\`\`\`json\n${json}\n\`\`\``,
      structured
    );
  });
}

export function n8nEdit(
  scope: McpScope,
  input: { flowId: string; expectVersion: string; ops: Array<Record<string, unknown>> }
): Promise<McpToolResult> {
  return guarded("garden_n8n_edit", input, async () => {
    if (!(await scope.nodeInScope(input.flowId))) return refuse(NOT_IN_REACH);
    const result = await editN8nFlow(scope.userId, input.flowId, {
      expectVersion: input.expectVersion,
      ops: input.ops.map(fromFlatOp),
    });
    if (result.refusal || !result.value) {
      if (result.current) {
        const outline = outlineWorkflow(result.current.workflow);
        return refuse(`${result.refusal}\n\n${outline}\n\nRead nodes in full with garden_n8n_read before retrying.`, {
          conflict: true,
          currentVersion: result.current.version,
          outline,
        });
      }
      return refuse(result.refusal ?? "The edit was refused.");
    }
    const v = result.value;
    if (!v.changed) {
      return ok(`Nothing changed: the flow already matches. Version ${v.version}.`, { version: v.version, changed: false, warnings: v.warnings });
    }
    const lines = [
      `Saved. Version ${v.version}.${v.active ? " The flow is active, so this is live now." : ""}`,
      v.changes.length ? `Changes:\n${v.changes.map((c) => `- ${c}`).join("\n")}` : "",
      v.warnings.length ? `Tell the user:\n${v.warnings.map((w) => `- ${w}`).join("\n")}` : "",
      "If the user has this flow open in the garden, its editor shows a reload notice; unsaved changes in their editor would be refused by n8n, not merged.",
    ];
    return ok(lines.filter(Boolean).join("\n\n"), { version: v.version, changed: true, active: v.active, changes: v.changes, warnings: v.warnings });
  });
}

export function n8nCreate(scope: McpScope, input: { parentId: string; title: string }): Promise<McpToolResult> {
  return guarded("garden_n8n_create", input, async () => {
    if (!(await scope.nodeInScope(input.parentId))) return refuse("That folder isn't in this token's reach (or doesn't exist).");
    const folder = await prisma.contentNode.findFirst({
      where: { id: input.parentId, ownerId: scope.userId, deletedAt: null },
      select: { contentType: true, title: true },
    });
    if (folder?.contentType !== "folder") return refuse("parentId must be a folder.");
    const created = await createNativeN8nFlow(scope.userId, { parentId: input.parentId, title: input.title });
    const loaded = await loadN8nFlow(scope.userId, created.contentId);
    const version = loaded.value?.version ?? null;
    return ok(
      `Created the n8n Flow "${input.title}" in "${folder.title}" (id ${created.contentId}). It starts with the garden's starter nodes (a Webhook the garden's Run calls, and steps that report back), and it's active.${version ? ` Version ${version} — edit it with garden_n8n_edit.` : ""}`,
      { flowId: created.contentId, version }
    );
  });
}

export function n8nRuns(scope: McpScope, input: { flowId: string; limit?: number }): Promise<McpToolResult> {
  return guarded("garden_n8n_runs", input, async () => {
    if (!(await scope.nodeInScope(input.flowId))) return refuse(NOT_IN_REACH);
    const result = await listN8nFlowRuns(scope.userId, input.flowId, input.limit ?? 5);
    if (result.refusal || !result.value) return refuse(result.refusal ?? NOT_IN_REACH);
    const { title, runs } = result.value;
    if (runs.length === 0) return ok(`"${title}" has no runs yet.`, { runs: [] });
    const text = runs
      .map((r) => {
        const head = `- ${r.id}: ${r.status}${r.mode ? ` (${r.mode})` : ""}${r.startedAt ? ` · ${r.startedAt}` : ""}${r.lastNode ? ` · last node "${r.lastNode}"` : ""}`;
        return r.errors.length ? `${head}\n${r.errors.map((e) => `    ${e}`).join("\n")}` : head;
      })
      .join("\n");
    return ok(`Recent runs of "${title}" (status and errors only; node output isn't shown):\n${text}`, { runs: runs as unknown as Record<string, unknown>[] });
  });
}

/**
 * Flows other members shared with this user (D12). Reads the stored snapshot
 * only — the sharer's flow and n8n are never touched — and logs the read.
 * Shared flows live outside the user's folders, so only a whole-garden token
 * reaches them: a token narrowed to folders stays narrowed.
 */
export function n8nShared(scope: McpScope, input: { shareId?: string }): Promise<McpToolResult> {
  return guarded("garden_n8n_shared", input, async () => {
    if (!scope.wholeGarden) {
      return refuse("Flows shared with the user aren't in this token's reach: only a token for the whole garden can read them.");
    }
    if (!input.shareId) {
      const shares = await listReceivedShares(scope.userId);
      if (shares.length === 0) return ok("No n8n Flows have been shared with the user.", { shares: [] });
      const text = shares
        .map((sh) => `- ${sh.id}: "${sh.title}" from ${sh.ownerUsername} (${sh.level === "settings" ? "structure + settings" : "structure only"}, shared ${sh.sharedAt})`)
        .join("\n");
      return ok(`n8n Flows shared with the user:\n${text}`, { shares: shares as unknown as Record<string, unknown>[] });
    }
    const result = await readShare(scope.userId, input.shareId, "mcp");
    if (result.refusal || !result.value) return refuse(result.refusal ?? "That shared flow isn't available.");
    const share = result.value;
    const head = `Shared by ${share.ownerUsername}. This is a read-only copy of what they chose to share; it can't be edited or run, and hidden values (‹hidden›, ‹trigger address›…) were removed on purpose — don't try to reconstruct them.`;
    const outline = outlineSharedFlow(share.projection);
    const full = tokensOf(JSON.stringify(share.projection)) <= FULL_READ_TOKEN_CAP;
    return ok(`${head}\n\n${outline}`, {
      share: { id: share.id, title: share.title, ownerUsername: share.ownerUsername, level: share.level, sharedAt: share.sharedAt },
      ...(full ? { projection: share.projection as unknown as Record<string, unknown> } : { truncated: true }),
    });
  });
}
