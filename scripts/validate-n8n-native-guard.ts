/**
 * n8n native-flow guard gate.
 *
 * An "n8n Flow" is authored in n8n's own editor: its steps live in n8n and the
 * stored Trellis graph is a blank placeholder. Compiling that placeholder and
 * pushing it overwrites the user's flow in n8n, and rebuilding the payload's
 * `n8n` metadata from scratch dropped `mode` and `serviceTokenId` (so teardown
 * could no longer revoke the callback token). Two layers:
 *
 *   1. The helpers in meta.ts: the native predicate, and the metadata merge
 *      that keeps what earlier writes recorded.
 *   2. The seams: every path that compiles + pushes, or that lets the AI read
 *      or write a workflow graph, must consult the predicate before acting.
 *      The list below IS the contract — add a seam here when you add one.
 *
 * Run: pnpm workflows:n8n:native:check
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  isNativeN8nFlow,
  mergePushedN8nMetadata,
  NativeN8nFlowError,
  NATIVE_N8N_FLOW_CODE,
  readN8nMetadata,
} from "@/extensions/workflows/server/engines/n8n/meta";

let failures = 0;
function check(label: string, condition: boolean, detail?: string) {
  if (!condition) {
    failures += 1;
    console.error(`  FAIL  ${label}${detail ? ` — got: ${detail}` : ""}`);
  }
}
const show = (v: unknown) => JSON.stringify(v);

// --- 1. Helpers -------------------------------------------------------------
{
  check("native flow is native", isNativeN8nFlow({ n8n: { mode: "native" } }));
  check("compiled flow is not native", !isNativeN8nFlow({ n8n: { mode: "compiled" } }));
  check("pre-mode compiled flow is not native", !isNativeN8nFlow({ n8n: { workflowId: "w1" } }));
  check("no metadata is not native", !isNativeN8nFlow(null) && !isNativeN8nFlow({}));
  check("array n8n is ignored", !isNativeN8nFlow({ n8n: ["native"] }));

  const err = new NativeN8nFlowError("My flow");
  check("refusal carries its code", err.code === NATIVE_N8N_FLOW_CODE, err.code);
  check("refusal names the flow", err.message.includes('"My flow"'), err.message);
  check("refusal is an Error", err instanceof Error);
}

{
  // A first push records the token it minted.
  const first = mergePushedN8nMetadata(
    { other: { keep: true } },
    { workflowId: "w1", webhookPath: "p1", credentialId: "c1", credentialName: "DG Callback", serviceTokenId: "t1" }
  );
  const n1 = readN8nMetadata(first);
  check("first push keeps other top-level keys", show((first as { other?: unknown }).other) === show({ keep: true }), show(first));
  check("first push records serviceTokenId", n1.serviceTokenId === "t1", show(n1));
  check("first push marks compiled", n1.mode === "compiled", show(n1));

  // A re-push reuses the credential and mints nothing: the recorded token
  // must survive (the old code rebuilt `n8n` and lost it).
  const again = mergePushedN8nMetadata(first, {
    workflowId: "w1",
    webhookPath: "p1",
    credentialId: "c1",
    credentialName: undefined,
    serviceTokenId: undefined,
  });
  const n2 = readN8nMetadata(again);
  check("re-push keeps serviceTokenId", n2.serviceTokenId === "t1", show(n2));
  check("re-push keeps credentialName", n2.credentialName === "DG Callback", show(n2));
  check("re-push keeps other top-level keys", show((again as { other?: unknown }).other) === show({ keep: true }), show(again));

  // Fields the push owns are overwritten.
  const moved = mergePushedN8nMetadata(first, { workflowId: "w2", webhookPath: "p2", credentialId: "c2" });
  const n3 = readN8nMetadata(moved);
  check("push overwrites the ids it owns", n3.workflowId === "w2" && n3.webhookPath === "p2" && n3.credentialId === "c2", show(n3));

  // Garbage in, sane out.
  const fromNothing = readN8nMetadata(mergePushedN8nMetadata("not-an-object", { workflowId: "w", webhookPath: "p", credentialId: "c" }));
  check("non-object metadata starts clean", fromNothing.workflowId === "w" && fromNothing.mode === "compiled", show(fromNothing));
}

// --- 2. Seams ---------------------------------------------------------------
const root = process.cwd();
const read = (file: string) => readFileSync(resolve(root, file), "utf8");

/** `before` must occur, and occur earlier than `after`, inside `source`. */
function checkOrder(label: string, source: string, before: RegExp, after: RegExp) {
  const b = source.search(before);
  const a = source.search(after);
  check(label, b !== -1 && a !== -1 && b < a, `guard at ${b}, action at ${a}`);
}

/** The body of one AI tool: from `name: tool({` to the next tool or EOF. */
function toolBody(source: string, name: string): string {
  const start = source.indexOf(`${name}: tool({`);
  if (start === -1) return "";
  const rest = source.slice(start + 1);
  const next = rest.search(/\n {4}[a-z_]+: tool\(\{/);
  return next === -1 ? rest : rest.slice(0, next);
}

{
  const push = read("extensions/workflows/server/engines/n8n/push.ts");
  checkOrder(
    "push.ts refuses native flows before compiling",
    push,
    /if \(isNativeN8nFlow\(node\.workflowPayload\.metadata\)\)\s*\{\s*throw new NativeN8nFlowError/,
    /compileGraphToN8n\(/
  );
  check(
    "push.ts writes metadata through mergePushedN8nMetadata",
    /mergePushedN8nMetadata\(node\.workflowPayload\.metadata/.test(push) && !/\n\s*n8n:\s*\{\s*workflowId/.test(push)
  );
  check("push.ts records the minted token id", /serviceTokenId = minted\.record\.id/.test(push));
}

{
  const graphRoute = read("app/api/workflows/content/[id]/graph/route.ts");
  checkOrder(
    "graph Save skips the push for native flows",
    graphRoute,
    /isNativeN8nFlow\(node\.workflowPayload\.metadata\)/,
    /await pushWorkflowToN8n\(/
  );
  const pushRoute = read("app/api/workflows/content/[id]/push-n8n/route.ts");
  check("push route maps the refusal to 409", /instanceof NativeN8nFlowError[\s\S]{0,80}errorResponse\(409/.test(pushRoute));
}

{
  const tools = read("lib/domain/ai/tools/workflow-tools.ts");
  const guard = /if \(resolved\.native\) return nativeFlowRefusal\(resolved, "(read|update|push)"\)/;
  checkOrder("get_workflow refuses native before reading", toolBody(tools, "get_workflow"), guard, /workflowGraphSchema\.safeParse\(resolved\.definition\)/);
  checkOrder("update_workflow refuses native before writing", toolBody(tools, "update_workflow"), guard, /prisma\.workflowPayload\.update\(/);
  checkOrder("push_workflow_to_n8n refuses native before pushing", toolBody(tools, "push_workflow_to_n8n"), guard, /await pushWorkflowToN8n\(/);
  const nativeAssignments = tools.match(/native: isNativeN8nFlow\(/g)?.length ?? 0;
  check("every resolveWorkflowNode branch sets `native`", nativeAssignments === 3, String(nativeAssignments));
}

if (failures > 0) {
  console.error(`\nn8n native-flow guard: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log("n8n native-flow guard: all checks passed.");
