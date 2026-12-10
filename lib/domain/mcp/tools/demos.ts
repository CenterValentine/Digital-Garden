import "server-only";

/**
 * MCP tools for Live Demos (LIVE-DEMOS-PLAN §14.3). Thin wrappers: scope and
 * ownership here, the operations in extensions/live-demos/server/ai-files.ts.
 * Every demo result ends with the "How to work on this demo" guidance (one
 * source, extensions/live-demos/lib/ai-guidance.ts), and the facts an agent
 * acts on ride in structuredContent too (Claude Code shows only that).
 * Toolchain demos' results also START with the cloud session's status line
 * (§14.8), so the AI can always tell the user what is running.
 */

import { logger } from "@/lib/core/logger";
import { holdingContentTypes } from "@/lib/domain/content/containers";
import { prisma } from "@/lib/database/client";
import { describeDemoAddress, demoWorkflowGuidance } from "@/extensions/live-demos/lib/ai-guidance";
import { sliceLines } from "@/extensions/live-demos/lib/site-files";
import {
  checkDemoFiles,
  createDemoForAi,
  deleteDemoPaths,
  demoPublishAction,
  editDemoFile,
  listDemoSite,
  readDemoFile,
  searchDemoSite,
  writeDemoFiles,
} from "@/extensions/live-demos/server/ai-files";
import { loadOwnedDemo, setDemoToolchain, type DemoRecord } from "@/extensions/live-demos/server/service";
import { noteDemoChange } from "@/extensions/live-demos/server/change-log";
import { runInWorkspace, type WorkspaceRunResult } from "@/extensions/live-demos/server/workspace";
import { WORKSPACE_FIRST_START_MESSAGE, workspaceStatusLine, workspaceView, type WorkspacePhase } from "@/extensions/live-demos/lib/workspace-policy";
import { renderDemoDraft, type DemoRenderWidth } from "@/extensions/live-demos/server/render";
import { listDemoDatabases, resolveDemoActions } from "@/extensions/live-demos/server/actions";
import { runDemoDataOp, type DemoDataInput } from "@/extensions/live-demos/server/demo-data";
import { planDemoSite } from "@/extensions/live-demos/server/service";
import { DEMO_ACTIONS_FILE } from "@/extensions/live-demos/lib/actions";
import { dependencyStatus, dependencyStatusFor, requestDependency } from "@/extensions/live-demos/server/deps";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";

const NOT_A_DEMO = "That id isn't a Live Demo reachable with this token. Find demos with garden_search (types [\"demo\"]).";

async function demoInScope(scope: McpScope, demoId: string): Promise<DemoRecord | null> {
  if (!(await scope.nodeInScope(demoId))) return null;
  return loadOwnedDemo(demoId, scope.userId);
}

function guidance(demo: DemoRecord): string {
  const { toolchain, buildCommand, outputDir } = demo.settings;
  return `\n\n${demoWorkflowGuidance({ demoId: demo.contentId, toolchain, buildCommand, outputDir })}`;
}

/** A toolchain demo's cloud session, as the first line of a result (§14.8). Empty for build-free demos. */
function statusLine(demo: DemoRecord, phase?: WorkspacePhase): string {
  if (!demo.settings.toolchain) return "";
  const view = workspaceView(demo.settings.workspace);
  return `${workspaceStatusLine(phase ?? (view.state === "running" ? "running" : view.state))}\n\n`;
}

async function guarded(tool: string, args: object, fn: () => Promise<McpToolResult>): Promise<McpToolResult> {
  try {
    return await fn();
  } catch (error) {
    logger.warn({ layer: "ai", event: `mcp:${tool}_caught`, summary: `${tool} failed`, error });
    return internalError(tool, error, Object.keys(args));
  }
}

/**
 * A demo tool, plus the dependency status line (LIVE-DEMOS-PLAN §16.3, like
 * the sandbox line, D21): the AI learns a request was decided without polling.
 */
async function guardedDemo(scope: McpScope, tool: string, args: object, fn: () => Promise<McpToolResult>): Promise<McpToolResult> {
  const result = await guarded(tool, args, fn);
  if (result.isError || (result.structuredContent as { refused?: boolean } | undefined)?.refused) return result;
  const status = await dependencyStatusFor(scope.userId).catch(() => null);
  if (!status?.line) return result;
  const first = result.content[0];
  if (first && first.type === "text") first.text = `${status.line}\n\n${first.text}`;
  result.structuredContent = { ...(result.structuredContent ?? {}), dependencyRequests: status.requests };
  return result;
}

export function dependencyRequest(scope: McpScope, input: { demoId: string; name: string; reason: string }): Promise<McpToolResult> {
  return guarded("garden_dependency_request", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    const outcome = await requestDependency({ name: input.name, reason: input.reason, demo: { id: demo.contentId, title: demo.title }, userId: scope.userId });
    if (outcome.status === "refused") return refuse(outcome.message);
    return ok(outcome.message, { name: input.name, status: outcome.status, autoClass: outcome.autoClass ?? null, lookAlike: outcome.lookAlike ?? null });
  });
}

export function dependencyStatusTool(scope: McpScope, input: { name?: string }): Promise<McpToolResult> {
  return guarded("garden_dependency_status", input, async () => {
    const status = await dependencyStatus(scope.userId, input.name);
    return ok(status.text, status.data);
  });
}

export function demoFiles(scope: McpScope, input: { demoId: string }): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_files", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    const listing = await listDemoSite(demo);
    const lines = listing.files.map((f) => `${f.path}  (${f.kind}${f.language ? `, ${f.language}` : ""}, ${f.bytes} B, updatedAt ${f.updatedAt})`);
    const text = [
      `Live Demo "${listing.demo.title}" — ${listing.demo.status}${listing.demo.expiresAt ? ` · expires ${listing.demo.expiresAt}` : " · no expiry"}`,
      describeDemoAddress(listing.demo.status, listing.demo.url),
      "",
      lines.length ? `Site files (${lines.length}):\n${lines.join("\n")}` : "No site files yet. Create index.html with garden_demo_write.",
      listing.problems.length ? `\nBlocking problems:\n- ${listing.problems.join("\n- ")}` : "",
      listing.notPublished.length ? `\nNot published (resources):\n- ${listing.notPublished.map((n) => `${n.title}: ${n.reason}`).join("\n- ")}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    return ok(statusLine(demo) + text + guidance(demo), { ...listing, toolchain: demo.settings.toolchain, workspace: workspaceView(demo.settings.workspace) });
  });
}

export function demoRead(scope: McpScope, input: { demoId: string; path: string; offset?: number; limit?: number }): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_read", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    const file = await readDemoFile(demo, input.path);
    if (file.error) return refuse(file.error);
    if (file.text === undefined) {
      return ok(`${file.path} is an uploaded file (${file.mimeType}, ${file.bytes} B), not text. updatedAt ${file.updatedAt}.`, {
        path: file.path,
        kind: "file",
        mimeType: file.mimeType,
        bytes: file.bytes,
        updatedAt: file.updatedAt,
      });
    }
    const part = sliceLines(file.text, input.offset, input.limit);
    const header = `${file.path} (${file.kind}, ${file.bytes} B, ${part.totalLines} lines) updatedAt ${file.updatedAt}${part.nextOffset ? ` — more from line ${part.nextOffset}` : ""}`;
    return ok(`${header}\n\n${part.text}`, {
      path: file.path,
      kind: file.kind,
      updatedAt: file.updatedAt,
      totalLines: part.totalLines,
      nextOffset: part.nextOffset,
      content: part.text,
    });
  });
}

export function demoSearch(scope: McpScope, input: { demoId: string; query: string; regex?: boolean; caseSensitive?: boolean }): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_search", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    const result = await searchDemoSite(demo, input.query, { regex: input.regex, caseSensitive: input.caseSensitive });
    if (result.error) return refuse(result.error);
    const text = result.matches.length
      ? result.matches.map((m) => `${m.path}:${m.line}: ${m.text}`).join("\n") + (result.truncated ? "\n(more matches; narrow the query)" : "")
      : "No matches.";
    return ok(text, { matches: result.matches, truncated: result.truncated });
  });
}

export function demoEdit(
  scope: McpScope,
  input: { demoId: string; path: string; expectUpdatedAt: string; edits: Array<{ oldText: string; newText: string }> },
): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_edit", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    const result = await editDemoFile(demo, input.path, input.edits, input.expectUpdatedAt);
    if (result.error) return refuse(result.error);
    noteDemoChange(demo.contentId, "ai", result.path);
    return ok(
      `Edited ${result.path} (${input.edits.length} change${input.edits.length === 1 ? "" : "s"}). Now updatedAt ${result.updatedAt}. The draft shows it now; the public address changes when you publish.`,
      { path: result.path, updatedAt: result.updatedAt, edits: input.edits.length },
    );
  });
}

export function demoWrite(
  scope: McpScope,
  input: { demoId: string; files: Array<{ path: string; content: string; expectUpdatedAt?: string }> },
): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_write", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    const results = await writeDemoFiles(demo, input.files);
    const done = results.filter((r) => r.action !== "refused");
    if (done.length) noteDemoChange(demo.contentId, "ai", done.length === 1 ? done[0].path : null);
    const text = results
      .map((r) => (r.action === "refused" ? `✗ ${r.path}: ${r.reason}` : `✓ ${r.path} ${r.action} (updatedAt ${r.updatedAt})`))
      .join("\n");
    const summary = `${done.length} of ${results.length} written. The draft shows them now; the public address changes when you publish.`;
    const result = ok(`${text}\n\n${summary}`, { results, written: done.length, refused: results.length - done.length });
    return done.length === 0 ? { ...result, isError: true } : result;
  });
}

export function demoDelete(scope: McpScope, input: { demoId: string; paths: string[] }): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_delete", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    const results = await deleteDemoPaths(demo, input.paths);
    const removed = results.filter((r) => r.action !== "refused");
    if (removed.length) noteDemoChange(demo.contentId, "ai", removed.length === 1 ? removed[0].path : null);
    const text = results.map((r) => (r.action === "refused" ? `✗ ${r.path}: ${r.reason}` : `✓ ${r.path} ${r.reason}`)).join("\n");
    return ok(text, { results });
  });
}

export function demoCreate(
  scope: McpScope,
  input: { parentId: string; title: string; slugPrefix?: string; expiresInDays?: number; starter?: boolean },
): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_create", input, async () => {
    if (!(await scope.nodeInScope(input.parentId))) {
      return refuse("That parent isn't reachable with this token. Use garden_list_tree to choose a folder.");
    }
    const parent = await prisma.contentNode.findFirst({
      where: { id: input.parentId, ownerId: scope.userId, deletedAt: null, contentType: { in: holdingContentTypes() as never[] } },
      select: { id: true },
    });
    if (!parent) return refuse("That parent can't hold content (it must be a folder or a note).");
    const created = await createDemoForAi({
      userId: scope.userId,
      parentId: parent.id,
      title: input.title,
      slugPrefix: input.slugPrefix,
      expiresInDays: input.expiresInDays,
      starter: input.starter,
    });
    if (created.error || !created.demo) return refuse(created.error ?? "Couldn't create the demo.");
    const demo = created.demo;
    const listing = await listDemoSite(demo);
    return ok(
      `Created the Live Demo "${demo.title}" (${demo.contentId}) as a DRAFT with ${listing.files.length} starter file(s). ${describeDemoAddress("draft", listing.demo.url)}` +
        guidance(demo),
      { demoId: demo.contentId, slug: demo.slug, url: listing.demo.url, status: "draft", files: listing.files },
    );
  });
}

export function demoPublish(
  scope: McpScope,
  input: { demoId: string; action: "publish" | "unpublish" | "extend" | "status" | "toolchain"; days?: number; enabled?: boolean },
): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_publish", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    if (input.action === "toolchain") {
      const on = input.enabled !== false;
      if (on !== demo.settings.toolchain) await setDemoToolchain(demo, on);
      const text = on
        ? "Toolchain mode is on: this demo publishes a BUILD, not its source files. dist/, build/ and out/ stay out of the garden, and on a Mac every source file stays downloaded so the build can run."
        : "Toolchain mode is off: the demo's files publish as they are, with no build step.";
      return ok(statusLine(demo) + text + guidance(demo), { action: "toolchain", toolchain: on });
    }
    const result = await demoPublishAction(demo, input.action as "publish" | "unpublish" | "extend" | "status", input.days);
    if (input.action === "publish") {
      const outcome = result.outcome;
      const issues = outcome?.preflight.issues ?? [];
      if (!outcome?.published) {
        const blocking = issues.filter((i) => i.severity === "block").map((i) => `- ${i.message}`);
        return refuse(`Not published. Fix these first:\n${blocking.join("\n")}`, { published: false, issues });
      }
      const warnings = issues.filter((i) => i.severity === "warn").map((i) => `- ${i.message}`);
      return ok(
        `Published ${outcome.fileCount} files to ${outcome.url}.${warnings.length ? `\nWarnings:\n${warnings.join("\n")}` : ""} Tell the user the address; it stays public until it expires or is unpublished.`,
        { published: true, url: outcome.url, releaseId: outcome.releaseId, fileCount: outcome.fileCount, issues },
      );
    }
    const text =
      input.action === "unpublish"
        ? "Unpublished: the address now shows nothing. Releases are kept; publish again any time."
        : input.action === "extend"
          ? `Extended: the address now serves until ${result.expiresAt}.`
          : `Status: ${result.status}${result.expiresAt ? `, expires ${result.expiresAt}` : ", no expiry"}. ${describeDemoAddress(result.status ?? "draft", result.url ?? "")}`;
    return ok(text + guidance(demo), { action: input.action, status: result.status, expiresAt: result.expiresAt ?? null, url: result.url });
  });
}

function checkText(result: { files: number; issues: Array<{ path: string; severity: string; message: string }> }): string {
  if (result.issues.length === 0) return `Checked ${result.files} file(s): every referenced file exists, and pages have a title and a viewport tag.`;
  return `Checked ${result.files} file(s); ${result.issues.length} issue(s):\n${result.issues.map((i) => `- ${i.severity === "error" ? "✗" : "!"} ${i.path} ${i.message}`).join("\n")}`;
}

export function demoCheck(scope: McpScope, input: { demoId: string }): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_check", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    const result = await checkDemoFiles(demo);
    return ok(`${checkText(result)}\nThis check reads the files only; it can't see layout or script errors (garden_demo_render does).`, { ...result });
  });
}

export function demoRender(
  scope: McpScope,
  input: { demoId: string; path?: string; width?: DemoRenderWidth; fullPage?: boolean },
): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_render", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    const shot = await renderDemoDraft(demo, scope.userId, input);
    if (!shot.view) {
      // No browser reachable: never leave the AI blind — run the file check instead.
      const result = await checkDemoFiles(demo);
      return ok(
        `Couldn't render the draft: ${shot.unavailable}. Ran the browser-free check instead.\n${checkText(result)}\nTell the user you couldn't see the page itself; they can open the draft in the garden.`,
        { rendered: false, unavailable: shot.unavailable, ...result },
      );
    }
    const view = shot.view;
    const problems = [
      ...view.consoleErrors.map((e) => `console: ${e}`),
      ...view.failedRequests.map((r) => `request: ${r.url} → ${r.status ?? r.reason}`),
    ];
    const text = [
      `Rendered the DRAFT of "${demo.title}" at ${input.width ?? "desktop"} (${shot.viewport.width}×${shot.viewport.height}): ${view.shown}${view.status ? ` (HTTP ${view.status})` : ""}${view.title ? ` — title "${view.title}"` : ""}.`,
      problems.length ? `Problems (${problems.length}):\n- ${problems.join("\n- ")}` : "No console errors or failed requests.",
      "The screenshot is attached.",
    ].join("\n");
    return {
      content: [
        { type: "text", text },
        { type: "image", data: view.imageBase64, mimeType: "image/jpeg" },
      ],
      structuredContent: {
        rendered: true,
        shown: view.shown,
        status: view.status ?? null,
        title: view.title || null,
        consoleErrors: view.consoleErrors,
        failedRequests: view.failedRequests,
        viewport: shot.viewport,
        renderedBy: shot.backend ?? null,
      },
    };
  });
}

function runText(demo: DemoRecord, command: string | undefined, run: WorkspaceRunResult): string {
  const parts: string[] = [workspaceStatusLine(run.phase)];
  if (run.firstStart) parts.push(WORKSPACE_FIRST_START_MESSAGE);
  if (run.rebuilt) parts.push("The workspace's saved packages had expired, so it started fresh from the garden's files: run npm install before building.");
  if (run.pausedOther?.length) parts.push(`Paused the cloud session of ${run.pausedOther.map((t) => `"${t}"`).join(", ")} (one runs at a time).`);
  if (run.pushed && (run.pushed.written || run.pushed.removed)) {
    parts.push(`Brought ${run.pushed.written} changed file(s) in from the garden${run.pushed.removed ? ` and removed ${run.pushed.removed}` : ""} first.`);
  }
  if (run.command) {
    const out = [run.command.stdout.trim(), run.command.stderr.trim() ? `stderr:\n${run.command.stderr.trim()}` : ""].filter(Boolean).join("\n");
    parts.push(`$ ${command}\n→ exit ${run.command.exitCode} after ${run.command.seconds}s${out ? `\n${out}` : ""}`);
  }
  if (run.pulled) {
    const p = run.pulled;
    if (p.written.length) parts.push(`Saved ${p.written.length} changed file(s) to the garden: ${p.written.slice(0, 20).join(", ")}${p.written.length > 20 ? "…" : ""}`);
    if (p.refused.length) parts.push(`Not saved to the garden:\n- ${p.refused.map((r) => `${r.path}: ${r.reason}`).join("\n- ")}`);
    if (p.kept.length) parts.push(`${p.kept.length} file(s) stay in the workspace only (e.g. ${p.kept.slice(0, 3).map((k) => `${k.path}: ${k.reason}`).join("; ")}).`);
  }
  if (run.published?.published) parts.push(`Published ${run.published.fileCount} files to ${run.published.url}. Tell the user the address.`);
  else if (run.published) {
    const blocking = run.published.preflight.issues.filter((i) => i.severity === "block").map((i) => `- ${i.message}`);
    parts.push(`Not published:\n${blocking.join("\n")}`);
  } else if (run.publishError) parts.push(run.publishError);
  if (run.serving) parts.push("The dev server is starting in the background. The user sees it live in the garden's Live Demo viewer (the draft); never share a draft address. garden_demo_render shows the published build, not the dev server.");
  return parts.join("\n\n") + guidance(demo);
}

export function demoRun(
  scope: McpScope,
  input: { demoId: string; command?: string; timeoutSeconds?: number; publish?: boolean; serve?: boolean; stop?: boolean },
): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_run", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    if (!demo.settings.toolchain && !input.stop) {
      return refuse(
        "This demo has no build step, so nothing needs to run: its files publish as they are (garden_demo_publish). If it does need npm (a package.json with a build script), switch on toolchain mode first: garden_demo_publish {action: \"toolchain\"}.",
      );
    }
    const run = await runInWorkspace(demo, scope.userId, input);
    if (run.error) return refuse(`${workspaceStatusLine(run.phase)}\n\n${run.error}`, { phase: run.phase });
    const failed = Boolean(run.command && run.command.exitCode !== 0);
    const result = ok(runText(demo, input.command, run), {
      phase: run.phase,
      exitCode: run.command?.exitCode ?? null,
      saved: run.pulled?.written ?? [],
      published: run.published?.published ?? false,
      url: run.published?.published ? run.published.url : null,
      serving: run.serving ?? false,
    });
    return failed ? { ...result, isError: true } : result;
  });
}

/** The actions file as it resolves now, in words the AI can act on. */
function actionsText(state: { declared: boolean; actions: Array<{ alias: string; kind: string; databaseTitle: string; fields: Array<{ field: string; columnName: string }> }>; errors: string[] }, disabled: string[]): string {
  if (!state.declared) {
    return `No ${DEMO_ACTIONS_FILE} yet. To give the page a backend, write one at the site root (garden_demo_write), e.g. {"actions": {"lead-form": {"kind": "db.insert", "database": "Leads", "fields": ["Name", "Email"]}}}, and call it from the page with <script src="/_dg/sdk.js"></script> then dg.call("lead-form", {Name, Email}).`;
  }
  if (state.errors.length) return `${DEMO_ACTIONS_FILE} has problems (publishing is blocked until they're fixed):\n- ${state.errors.join("\n- ")}`;
  if (state.actions.length === 0) return `${DEMO_ACTIONS_FILE} declares no actions.`;
  return `Actions (${DEMO_ACTIONS_FILE}):\n${state.actions
    .map((a) => `- ${a.alias}: ${a.kind} on "${a.databaseTitle}" (${a.fields.map((f) => (f.field === f.columnName ? f.field : `${f.field}→${f.columnName}`)).join(", ")})${disabled.includes(a.alias) ? " — switched OFF in the Live Demo tab" : ""}`)
    .join("\n")}\nA published release keeps the actions it was published with; drafts use the file as it is now.`;
}

export function demoData(scope: McpScope, input: Omit<DemoDataInput, "op"> & { demoId: string; op: DemoDataInput["op"] | "list" }): Promise<McpToolResult> {
  return guardedDemo(scope, "garden_demo_data", input, async () => {
    const demo = await demoInScope(scope, input.demoId);
    if (!demo) return refuse(NOT_A_DEMO);
    if (input.op === "list") {
      const [databases, state] = await Promise.all([listDemoDatabases(demo), planDemoSite(demo).then((site) => resolveDemoActions(demo, site))]);
      const dbLines = databases.map((d) => {
        const seed = demo.settings.seeds[d.id];
        return `- ${d.path} (${d.id})${seed ? ` · seed: ${seed.rows} rows saved ${seed.savedAt}` : " · no seed"}`;
      });
      const text = [
        databases.length ? `Databases inside the demo (${databases.length}):\n${dbLines.join("\n")}` : "No databases inside the demo yet. op create makes one.",
        "",
        actionsText(state, demo.settings.actionsDisabled),
      ].join("\n");
      return ok(text, {
        databases: databases.map((d) => ({ ...d, seed: demo.settings.seeds[d.id] ?? null })),
        actions: state.actions,
        actionErrors: state.errors,
        actionsDisabled: demo.settings.actionsDisabled,
      });
    }
    const outcome = await runDemoDataOp(demo, { ...input, op: input.op }, scope.userId);
    if (!outcome.ok) return refuse(outcome.message);
    const next =
      input.op === "create"
        ? ` Wire it to the page in ${DEMO_ACTIONS_FILE} (op list shows how the file resolves).`
        : "";
    return ok(outcome.message + next, { op: input.op, databaseId: outcome.databaseId ?? null });
  });
}
