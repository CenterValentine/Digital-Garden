/**
 * The one gate every Scribe tool call passes (owner decision 2026-12-30).
 *
 * The rule, enforced where the tool runs:
 *
 *   A call executes only if THIS request's own policy check cleared it, or an
 *   approval the person recorded for exactly this call is spent. Else nothing
 *   happens.
 *
 * Why it can't live in `needsApproval` alone: the AI SDK runs an approved call
 * with the arguments found in the message history, and that history is sent by
 * the browser. It does not call `needsApproval` again. So the history is never
 * evidence of anything; the server's own record is.
 *
 * Pure apart from the injected store, so `scribe:check` can attack it.
 */

import { ungivenAddresses, type AddressBook } from "@/lib/domain/ai/egress/addresses";
import { cardReason, scribeToolRisk, type CardReason } from "./tool-risk";

export interface ScribeCall {
  toolCallId: string;
  tool: string;
  input: unknown;
}

export interface ScribeApprovalStore {
  /** Record that this exact call is waiting for the person. */
  request(call: ScribeCall, reason: CardReason, ungiven: readonly string[]): Promise<void>;
  /** Spend an APPROVED record matching this exact call. At most once ever. */
  spend(call: ScribeCall): Promise<boolean>;
}

export interface ScribeGuardContext {
  allowChanges: boolean;
  addresses: AddressBook | undefined;
  store: ScribeApprovalStore;
}

export const SCRIBE_NOT_APPROVED =
  "Not run: this needs the user's approval and there is no approval on record for exactly this call. " +
  "Nothing changed. Don't say it happened; tell the user it wasn't approved (an approval lasts 15 minutes and covers one run).";

/** Passed to a tool's execute when the person approved this very call. */
export interface GuardedOptions {
  toolCallId: string;
  scribeApproved?: boolean;
}

type AnyTool = {
  execute?: (input: unknown, options: GuardedOptions) => unknown;
  needsApproval?: unknown;
  [key: string]: unknown;
};

/** Key order and `undefined` never change what a call is. */
export function canonicalInput(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalInput).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalInput(record[k])}`)
    .join(",")}}`;
}

export function guardScribeTools<T extends Record<string, unknown>>(tools: T, ctx: ScribeGuardContext): T {
  // Calls this request checked and found free. Keyed by the whole call: ids
  // come from the model, which can repeat one with different arguments.
  const cleared = new Set<string>();
  const key = (call: ScribeCall) => canonicalInput([call.toolCallId, call.tool, call.input]);

  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(tools)) {
    const tool = value as AnyTool;
    // A tool that runs in the browser can't be held here, so Scribe doesn't get it.
    if (!tool || typeof tool.execute !== "function") continue;
    const execute = tool.execute;
    const own = tool.needsApproval;

    out[name] = {
      ...tool,
      needsApproval: async (input: unknown, options: { toolCallId: string }) => {
        const call: ScribeCall = { toolCallId: options.toolCallId, tool: name, input };
        const ungiven = ungivenAddresses(input, ctx.addresses);
        let reason = cardReason({ tool: name, allowChanges: ctx.allowChanges, ungiven });
        // A read may have its own reason to ask (a very large one). A change's
        // own rule is replaced by the one above.
        if (!reason && scribeToolRisk(name) === "read" && name !== "read_page") {
          const asks = typeof own === "function" ? await own(input, options) : own === true;
          if (asks) reason = "always";
        }
        if (!reason) {
          cleared.add(key(call));
          return false;
        }
        await ctx.store.request(call, reason, ungiven);
        return true;
      },
      execute: async (input: unknown, options: GuardedOptions) => {
        const call: ScribeCall = { toolCallId: options.toolCallId, tool: name, input };
        if (cleared.delete(key(call))) {
          return execute(input, { ...options, scribeApproved: false });
        }
        if (await ctx.store.spend(call)) {
          return execute(input, { ...options, scribeApproved: true });
        }
        return SCRIBE_NOT_APPROVED;
      },
    };
  }
  return out as T;
}
