/**
 * Scribe directness rule (SCRIBE-PLAN P3, D5) — pure.
 *
 * A landing may execute WITHOUT an approval card only when every input says
 * yes. Model confidence is not an input: folder-assist's `memoryReferenced`
 * rule is the precedent, and the owner's decision (2026-09-26) keeps it —
 * the first landing on any target is always a proposal.
 *
 * Pinned by scripts/validate-scribe.ts across the eight combinations.
 *
 * Flat shape with an optional `reason` (not a discriminated union): this
 * tsconfig is not strict, so `if (!v.direct) v.reason` would not narrow.
 */

export interface DirectnessInputs {
  /** The ledger knows this intent → this target, newest status `landed`. */
  ledgerLanded: boolean;
  /**
   * Capsule coverage of the target (or its folder): `AgenticMetadata` row
   * present and not `contextDirty`. `none` and `stale` both block.
   */
  coverage: "fresh" | "stale" | "none";
  /**
   * The write validated cleanly in a dry run — every named column exists and
   * is writable, no relation cells. A write with any rejection proposes.
   */
  dryRunClean: boolean;
}

export type DirectnessReason = "first-landing" | "context-not-fresh" | "validation";

export interface DirectnessVerdict {
  direct: boolean;
  /** Present only when `direct` is false. */
  reason?: DirectnessReason;
}

export function shouldLandDirectly(inputs: DirectnessInputs): DirectnessVerdict {
  if (!inputs.ledgerLanded) return { direct: false, reason: "first-landing" };
  if (inputs.coverage !== "fresh") return { direct: false, reason: "context-not-fresh" };
  if (!inputs.dryRunClean) return { direct: false, reason: "validation" };
  return { direct: true };
}

/** Human line for the chip / durable transcript line (§5). */
export function describeDirectness(v: DirectnessVerdict): string {
  if (v.direct) return "direct (prior landing, context fresh)";
  switch (v.reason) {
    case "context-not-fresh":
      return "proposal (target context is stale)";
    case "validation":
      return "proposal (values need review)";
    case "first-landing":
    default:
      return "proposal (first landing on this target)";
  }
}
