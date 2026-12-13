/**
 * n8n engine identity + per-workflow push metadata. Kept separate from push.ts
 * so dispatch can read it without importing the compiler/REST client.
 */

/** Payload-level engine tag (graph-engine namespace), like "wdk-interpreter@1". */
export const N8N_PAYLOAD_ENGINE = "n8n@1";
/** Adapter-registry key (definition.engine), like "wdk". */
export const N8N_ADAPTER_ENGINE = "n8n";

export interface N8nPushMetadata {
  workflowId?: string;
  webhookPath?: string;
  credentialId?: string;
  credentialName?: string;
  /** "native" = authored in n8n's editor; "compiled" = compiled from a Trellis graph. */
  mode?: "native" | "compiled";
  /** The callback credential's service token; purge-time teardown revokes it. */
  serviceTokenId?: string;
}

/** Extract the `.n8n` push metadata from a WorkflowPayload.metadata JSON value. */
export function readN8nMetadata(metadata: unknown): N8nPushMetadata {
  if (metadata && typeof metadata === "object" && "n8n" in metadata) {
    const n8n = (metadata as { n8n?: unknown }).n8n;
    if (n8n && typeof n8n === "object" && !Array.isArray(n8n)) {
      return n8n as N8nPushMetadata;
    }
  }
  return {};
}

/**
 * True for an "n8n Flow": authored in n8n's own editor, so its steps live in
 * n8n and the stored Trellis graph is only a blank placeholder. Nothing may
 * compile that placeholder and push it — it would overwrite the user's flow.
 */
export function isNativeN8nFlow(metadata: unknown): boolean {
  return readN8nMetadata(metadata).mode === "native";
}

export const NATIVE_N8N_FLOW_CODE = "NATIVE_N8N_FLOW";

/** Refusal from pushWorkflowToN8n for a native n8n Flow (routes map it to 409). */
export class NativeN8nFlowError extends Error {
  readonly code = NATIVE_N8N_FLOW_CODE;
  constructor(title: string) {
    super(
      `"${title}" is an n8n Flow, built in n8n's own editor. Its steps live in n8n, so the app will not compile its placeholder graph over them. Edit it in n8n.`
    );
    this.name = "NativeN8nFlowError";
  }
}

/**
 * The payload metadata to store after a compiled push. Keeps everything
 * already recorded (other top-level keys, and `n8n.serviceTokenId` so
 * teardown can still revoke the token) and overwrites only what the push
 * owns. Rebuilding `n8n` from scratch here once dropped those fields.
 */
export function mergePushedN8nMetadata(
  existingMetadata: unknown,
  pushed: Required<Pick<N8nPushMetadata, "workflowId" | "webhookPath" | "credentialId">> &
    Pick<N8nPushMetadata, "credentialName" | "serviceTokenId">
): Record<string, unknown> {
  const existing =
    existingMetadata && typeof existingMetadata === "object" && !Array.isArray(existingMetadata)
      ? (existingMetadata as Record<string, unknown>)
      : {};
  const previous = readN8nMetadata(existingMetadata);
  const next: N8nPushMetadata = {
    ...previous,
    workflowId: pushed.workflowId,
    webhookPath: pushed.webhookPath,
    credentialId: pushed.credentialId,
    credentialName: pushed.credentialName ?? previous.credentialName,
    serviceTokenId: pushed.serviceTokenId ?? previous.serviceTokenId,
    mode: "compiled",
  };
  return { ...existing, n8n: next };
}
