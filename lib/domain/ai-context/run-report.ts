/**
 * What one explicit "Generate context" run did, and how the toast says it
 * (#224). Client-safe: no Prisma, no AI SDK — the panel imports this.
 */

import { formatUsdEstimate } from "@/lib/features/ai-connections/usage/pricing";

export interface ContextRunReport {
  modelId: string;
  /** The user's own name for the connection that was billed. */
  connectionLabel: string;
  mode: "STANDARD" | "ENHANCED";
  /** Enhanced mode ran on the Standard model: it has none of its own set. */
  enhancedFellBack: boolean;
  inputTokens?: number;
  outputTokens?: number;
  /** List-price estimate; absent for a model with no price row. */
  costUsd?: number;
  durationMs: number;
  /** No readable text: the model worked from the title and type alone. */
  sourceEmpty: boolean;
  /** No earlier AI text existed. */
  firstRun: boolean;
  /** Every AI section came back identical to what was already there. */
  unchanged: boolean;
}

const MODE_NAMES: Record<ContextRunReport["mode"], string> = {
  STANDARD: "Standard",
  ENHANCED: "Enhanced",
};

function compactCount(value: number): string {
  return value < 1000 ? String(value) : `${(value / 1000).toFixed(1)}k`;
}

/** Toast title and description (one fact group per line). */
export function describeContextRun(
  run: ContextRunReport,
  itemTitle: string
): { title: string; description: string } {
  const verb = run.unchanged
    ? "Context unchanged"
    : run.firstRun
      ? "Context generated"
      : "Context regenerated";

  const spend: string[] = [];
  if (run.inputTokens !== undefined && run.outputTokens !== undefined) {
    spend.push(
      `${compactCount(run.inputTokens)} tokens in, ${compactCount(run.outputTokens)} out`
    );
  }
  if (run.costUsd !== undefined) {
    spend.push(`about ${formatUsdEstimate(run.costUsd)}`);
  }
  spend.push(`${(run.durationMs / 1000).toFixed(1)} s`);

  const lines = [
    `${MODE_NAMES[run.mode]} · ${run.modelId} · ${run.connectionLabel}`,
    spend.join(" · "),
  ];
  if (run.sourceEmpty) {
    lines.push("No readable text, so this was written from the title alone.");
  }
  if (run.enhancedFellBack) {
    lines.push("Enhanced has no model of its own set, so it used the Standard one.");
  }

  return { title: `${verb}: ${itemTitle}`, description: lines.join("\n") };
}
