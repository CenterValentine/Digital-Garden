import "server-only";

/**
 * n8n Flows for agents (N8N-FOR-USERS-PLAN §0 step 6): read, edit, create and
 * inspect runs, ALWAYS with the flow owner's own n8n key (`n8nAuthFor`), so
 * n8n itself refuses a flow outside that user's space on top of the garden's
 * ownership check.
 *
 * Overwrite safety, both directions:
 *  - agent vs canvas: every edit carries the `version` the agent read; the
 *    flow is re-read right before the save and anything different (a canvas
 *    save, another agent) refuses the edit with the current version.
 *  - canvas vs agent: n8n's editor sends a checksum with each save and n8n
 *    refuses a save over a newer copy (verified in n8n 2.10.2,
 *    `WorkflowService._detectConflicts`). n8n does NOT tell an open editor about
 *    API edits, so each edit stamps `metadata.n8n.agentEdit` and the garden's
 *    viewer shows "Changed by your assistant — Reload".
 * The re-read → save gap is milliseconds; n8n's public API has no
 * compare-and-set, so that window is accepted (plan §0).
 */

import { prisma } from "@/lib/database/client";
import { Prisma } from "@/lib/database/generated/prisma";

import { N8nAccountError } from "../../n8n-access/account";
import { n8nAuthFor } from "../../n8n-access/client-for";
import type { N8nAuth } from "./client";
export { isN8nOffline } from "./client";
import {
  getN8nWorkflowRaw,
  isN8nConfigured,
  listN8nExecutionsRaw,
  N8nRequestError,
  putN8nWorkflowRaw,
} from "./client";
import {
  applyN8nEdits,
  describeChanges,
  editableFrom,
  summarizeExecution,
  toPutBody,
  workflowVersion,
  type FlowRunSummary,
  type GardenWiring,
  type N8nEditableWorkflow,
  type N8nEditOp,
} from "./edit-ops";
import { N8N_PAYLOAD_ENGINE, readN8nMetadata, type N8nPushMetadata } from "./meta";

/** Stamped on every agent edit; the viewer reads it to offer a reload. */
export interface N8nAgentEditStamp {
  at: string;
  version: string;
}

export interface LoadedFlow {
  contentId: string;
  title: string;
  meta: N8nPushMetadata;
  auth: N8nAuth | undefined;
  workflowId: string;
  active: boolean;
  updatedAt: string | null;
  workflow: N8nEditableWorkflow;
  version: string;
}

/** Flat result (this tsconfig doesn't narrow unions): `refusal` set = stop and relay it. */
export interface FlowResult<T> {
  refusal?: string;
  value?: T;
}

async function authFor(ownerId: string): Promise<FlowResult<N8nAuth | undefined>> {
  try {
    return { value: await n8nAuthFor(ownerId) };
  } catch (error) {
    if (error instanceof N8nAccountError) return { refusal: n8nAccountRefusal(error) };
    throw error;
  }
}

/** A role problem reads as one; anything else is a setup failure, not a permissions question. */
export function n8nAccountRefusal(error: N8nAccountError): string {
  return error.code === "not_member"
    ? "Your account can't use n8n yet: n8n Flows need the member role. Ask the garden's owner for access."
    : "Your n8n account couldn't be prepared just now. Nothing was changed; try again shortly, and tell the user if it keeps failing.";
}

/** Find the user's n8n Flow and read it from n8n with their own key. */
export async function loadN8nFlow(ownerId: string, contentId: string): Promise<FlowResult<LoadedFlow>> {
  if (!isN8nConfigured()) return { refusal: "n8n isn't configured on this garden." };
  const node = await prisma.contentNode.findFirst({
    where: { id: contentId, ownerId, deletedAt: null },
    select: { id: true, title: true, contentType: true, workflowPayload: { select: { engine: true, metadata: true } } },
  });
  if (!node) return { refusal: "No such item in your garden." };
  if (node.contentType !== "workflow" || node.workflowPayload?.engine !== N8N_PAYLOAD_ENGINE) {
    return { refusal: `"${node.title}" isn't an n8n Flow. Only n8n Flows (created with "New n8n Flow") can be read and edited with these tools.` };
  }
  const meta = readN8nMetadata(node.workflowPayload.metadata);
  if (!meta.workflowId) return { refusal: `"${node.title}" hasn't been created in n8n yet.` };

  const auth = await authFor(ownerId);
  if (auth.refusal) return { refusal: auth.refusal };
  const raw = await getN8nWorkflowRaw(meta.workflowId, auth.value);
  if (!raw) return { refusal: `n8n no longer has the workflow behind "${node.title}" (it may have been deleted in n8n).` };
  const workflow = editableFrom(raw);
  return {
    value: {
      contentId: node.id,
      title: node.title,
      meta,
      auth: auth.value,
      workflowId: meta.workflowId,
      active: raw.active === true,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
      workflow,
      version: workflowVersion(workflow),
    },
  };
}

export interface EditFlowValue {
  version: string;
  changed: boolean;
  changes: string[];
  warnings: string[];
  active: boolean;
  workflow: N8nEditableWorkflow;
}

export interface EditFlowResult extends FlowResult<EditFlowValue> {
  /** On a version conflict: what the flow is now, so the agent can re-plan. */
  current?: { version: string; workflow: N8nEditableWorkflow };
}

export async function editN8nFlow(
  ownerId: string,
  contentId: string,
  input: { expectVersion: string; ops: N8nEditOp[] }
): Promise<EditFlowResult> {
  const loaded = await loadN8nFlow(ownerId, contentId);
  if (loaded.refusal || !loaded.value) return { refusal: loaded.refusal };
  const flow = loaded.value;

  // A compiled flow is regenerated from the garden builder on every push, so
  // an n8n-side edit would be silently thrown away at the next push.
  if (flow.meta.mode !== "native") {
    return { refusal: `"${flow.title}" is built in the garden's workflow builder and compiled to n8n; edit it in the builder. Only n8n Flows authored in n8n can be edited here.` };
  }
  if (input.expectVersion !== flow.version) {
    return {
      refusal: `"${flow.title}" changed since you read it (you had version ${input.expectVersion}, it is now ${flow.version}) — the user may have saved it in the editor. Nothing was saved. Re-plan from the current copy below and retry with expectVersion "${flow.version}".`,
      current: { version: flow.version, workflow: flow.workflow },
    };
  }

  const wiring: GardenWiring = { webhookPath: flow.meta.webhookPath, credentialId: flow.meta.credentialId };
  const outcome = applyN8nEdits(flow.workflow, input.ops, wiring);
  if (outcome.error) return { refusal: outcome.error };

  const nextVersion = workflowVersion(outcome.workflow);
  if (nextVersion === flow.version) {
    return { value: { version: flow.version, changed: false, changes: [], warnings: outcome.warnings, active: flow.active, workflow: flow.workflow } };
  }

  // Last look before the save: a canvas save in the last few hundred ms wins.
  const fresh = await getN8nWorkflowRaw(flow.workflowId, flow.auth);
  if (!fresh) return { refusal: `n8n no longer has the workflow behind "${flow.title}".` };
  const freshWf = editableFrom(fresh);
  const freshVersion = workflowVersion(freshWf);
  if (freshVersion !== flow.version) {
    return {
      refusal: `"${flow.title}" was saved by someone else while your edit was being applied. Nothing was saved. Re-plan from the current copy below and retry with expectVersion "${freshVersion}".`,
      current: { version: freshVersion, workflow: freshWf },
    };
  }

  let saved: Record<string, unknown>;
  const warnings = [...outcome.warnings];
  try {
    saved = await putN8nWorkflowRaw(flow.workflowId, toPutBody(outcome.workflow), flow.auth);
  } catch (error) {
    if (!(error instanceof N8nRequestError) || error.status !== 400) throw error;
    // n8n stores the edit BEFORE re-publishing an active flow, so a 400 can
    // mean "saved, but couldn't publish". Look before reporting either way.
    const message = n8nMessage(error.body);
    const after = await getN8nWorkflowRaw(flow.workflowId, flow.auth);
    if (!after || workflowVersion(editableFrom(after)) === flow.version) {
      return { refusal: `n8n refused the edit: ${message}. Nothing was saved.` };
    }
    saved = after;
    warnings.push(`n8n saved the edit but then reported: ${message}. The flow may not be live; ask the user to check it in the editor.`);
  }
  const savedWf = editableFrom(saved);
  const savedVersion = workflowVersion(savedWf);
  await stampAgentEdit(contentId, { at: new Date().toISOString(), version: savedVersion });

  return {
    value: {
      version: savedVersion,
      changed: true,
      changes: describeChanges(flow.workflow, savedWf),
      warnings,
      active: saved.active === true,
      workflow: savedWf,
    },
  };
}

function n8nMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: unknown };
    if (typeof parsed.message === "string") return parsed.message.slice(0, 300);
  } catch {
    // not JSON
  }
  return body.slice(0, 300) || "unknown error";
}

/** Merge the stamp into the payload metadata; other keys (and other `n8n` keys) are kept. */
async function stampAgentEdit(contentId: string, stamp: N8nAgentEditStamp): Promise<void> {
  const payload = await prisma.workflowPayload.findUnique({ where: { contentId }, select: { metadata: true } });
  const metadata = payload?.metadata && typeof payload.metadata === "object" ? (payload.metadata as Record<string, unknown>) : {};
  const n8n = readN8nMetadata(metadata);
  await prisma.workflowPayload.update({
    where: { contentId },
    data: { metadata: { ...metadata, n8n: { ...n8n, agentEdit: stamp } } as unknown as Prisma.InputJsonValue },
  });
}

/** The viewer's poll: the last agent edit, from the garden's own database (n8n isn't called). */
export async function readAgentEditStamp(ownerId: string, contentId: string): Promise<N8nAgentEditStamp | null> {
  const node = await prisma.contentNode.findFirst({
    where: { id: contentId, ownerId, deletedAt: null },
    select: { workflowPayload: { select: { metadata: true } } },
  });
  const stamp = (readN8nMetadata(node?.workflowPayload?.metadata) as N8nPushMetadata & { agentEdit?: unknown }).agentEdit;
  if (!stamp || typeof stamp !== "object") return null;
  const { at, version } = stamp as Record<string, unknown>;
  return typeof at === "string" && typeof version === "string" ? { at, version } : null;
}

// ── runs ──────────────────────────────────────────────────────────────────

export async function listN8nFlowRuns(
  ownerId: string,
  contentId: string,
  limit: number
): Promise<FlowResult<{ title: string; runs: FlowRunSummary[] }>> {
  const loaded = await loadN8nFlow(ownerId, contentId);
  if (loaded.refusal || !loaded.value) return { refusal: loaded.refusal };
  const raw = await listN8nExecutionsRaw(loaded.value.workflowId, Math.min(Math.max(limit, 1), 10), loaded.value.auth);
  return { value: { title: loaded.value.title, runs: raw.map(summarizeExecution) } };
}
