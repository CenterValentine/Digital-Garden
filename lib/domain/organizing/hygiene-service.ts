import "server-only";

/**
 * One entry point for garden hygiene, shared by BOTH surfaces so they cannot
 * drift: the in-app chat's `find_clutter` and the MCP `garden_find_clutter` each
 * pass what they know about reach and get back the same text and the same shape.
 *
 * Reach is the only thing the surfaces differ on:
 *   - in-app: the whole garden (null) — the chat already sees everything the user owns;
 *   - MCP: the token's folders (`allowedIds`) and the workspaces whose view it may
 *     reach (`allowedWorkspaceIds`).
 *
 * READ-ONLY. No write is reachable from here (the gate fails on one).
 */

import { loadAiStaleTabs } from "@/extensions/workplaces/server/ai-visibility";
import {
  OVERVIEW_EXAMPLES,
  cutoffFor,
  daysFor,
  describeDuplicates,
  describeEmptyFolders,
  describeOrphans,
  describeOverview,
  describeStaleTabs,
  groupDuplicates,
  idleDays,
  isStaleTab,
  pageOf,
  rankByNeglect,
  rankStaleTabs,
  resolveLevers,
  withLeverNotes,
  type HygieneLevers,
  type Page,
} from "./hygiene-pure";
import {
  findDuplicateCandidates,
  findEmptyFolders,
  findOrphanNotes,
  inScope,
  resolveFolderScope,
  type IdScope,
} from "./hygiene-queries";

export interface HygieneReach {
  /** Content ids the caller may touch; null = the whole garden. */
  allowedIds: IdScope;
  /** Workspace ids (and benches) the caller may see through; null = every one the user lets AI see. */
  allowedWorkspaceIds: ReadonlySet<string> | null;
}

export const WHOLE_GARDEN: HygieneReach = { allowedIds: null, allowedWorkspaceIds: null };

export interface HygieneResult {
  /** What the model reads. */
  text: string;
  /** The same facts, structured (MCP structuredContent). Never carries body text. */
  data: Record<string, unknown>;
  refused: boolean;
}

const pageData = <T>(page: Page<T>) => ({ total: page.total, from: page.from, to: page.to, nextOffset: page.nextOffset });

export async function runHygiene(
  userId: string,
  rawArgs: Record<string, unknown> | null | undefined,
  reach: HygieneReach = WHOLE_GARDEN,
  now: Date = new Date()
): Promise<HygieneResult> {
  const levers = resolveLevers(rawArgs);
  if (levers.refusal) return { text: levers.refusal, data: { refused: true, reason: levers.refusal }, refused: true };

  // `folder` narrows everything that lives in a folder. Orphans live at the top level, so it cannot apply to them.
  const folder = await resolveFolderScope(userId, levers.folder, reach.allowedIds);
  if (folder.refusal) return { text: folder.refusal, data: { refused: true, reason: folder.refusal }, refused: true };
  if (levers.folder && levers.kind === "orphans") levers.notes.push("Orphan notes live at the top level, so the folder lever does not apply to them.");

  switch (levers.kind) {
    case "stale_tabs":
      return staleTabs(userId, levers, folder.scope, reach, now);
    case "orphans":
      return orphans(userId, levers, reach.allowedIds, now);
    case "duplicates":
      return duplicates(userId, levers, folder.scope);
    case "empty_folders":
      return emptyFolders(userId, levers, folder.scope, now);
    default:
      return overview(userId, levers, folder.scope, reach, now);
  }
}

async function staleTabRows(userId: string, levers: HygieneLevers, scope: IdScope, reach: HygieneReach, now: Date) {
  const days = daysFor("stale_tabs", levers);
  const cutoff = cutoffFor(now, days);
  const loaded = await loadAiStaleTabs(userId, { cutoff, workspace: levers.workspace, allowedWorkspaceIds: reach.allowedWorkspaceIds });
  if (loaded.workspaceUnavailable) {
    levers.notes.push(`I couldn't use the workspace "${(levers.workspace ?? "").slice(0, 60)}" (see list_workspaces), so this covers every workspace I can see.`);
  }
  const rows = loaded.rows
    .filter((r) => inScope(scope, r.contentId) && isStaleTab(r, cutoff))
    .map((r) => ({ id: r.contentId, title: r.title, type: r.type, parent: r.parent, workspaceId: r.workspaceId, workspaceName: r.workspaceName, addedAt: r.addedAt, updatedAt: r.updatedAt }));
  return rankStaleTabs(rows, now);
}

async function staleTabs(userId: string, levers: HygieneLevers, scope: IdScope, reach: HygieneReach, now: Date): Promise<HygieneResult> {
  const ranked = await staleTabRows(userId, levers, scope, reach, now);
  const page = pageOf(ranked, levers.limit, levers.offset);
  return {
    refused: false,
    text: withLeverNotes(describeStaleTabs(ranked, page, levers, now), levers),
    data: {
      kind: "stale_tabs",
      days: daysFor("stale_tabs", levers),
      ...pageData(page),
      notes: levers.notes,
      items: page.items.map((r) => ({ id: r.id, title: r.title, type: r.type, parent: r.parent, workspace: r.workspaceName, idleDays: idleDays(r, now) })),
    },
  };
}

async function orphans(userId: string, levers: HygieneLevers, reach: IdScope, now: Date): Promise<HygieneResult> {
  const days = daysFor("orphans", levers);
  const ranked = rankByNeglect(await findOrphanNotes(userId, cutoffFor(now, days), reach));
  const page = pageOf(ranked, levers.limit, levers.offset);
  return {
    refused: false,
    text: withLeverNotes(describeOrphans(page, levers, now), levers),
    data: {
      kind: "orphans",
      days,
      ...pageData(page),
      notes: levers.notes,
      items: page.items.map((r) => ({ id: r.id, title: r.title, type: r.type })),
    },
  };
}

async function duplicates(userId: string, levers: HygieneLevers, scope: IdScope): Promise<HygieneResult> {
  const groups = groupDuplicates(await findDuplicateCandidates(userId, scope));
  const page = pageOf(groups, levers.limit, levers.offset);
  return {
    refused: false,
    text: withLeverNotes(describeDuplicates(page, levers), levers),
    data: {
      kind: "duplicates",
      ...pageData(page),
      notes: levers.notes,
      groups: page.items.map((g) => ({ reason: g.reason, items: g.items.map((i) => ({ id: i.id, title: i.title, parent: i.parent })) })),
    },
  };
}

async function emptyFolders(userId: string, levers: HygieneLevers, scope: IdScope, now: Date): Promise<HygieneResult> {
  const days = daysFor("empty_folders", levers);
  const ranked = rankByNeglect(await findEmptyFolders(userId, cutoffFor(now, days), scope));
  const page = pageOf(ranked, levers.limit, levers.offset);
  return {
    refused: false,
    text: withLeverNotes(describeEmptyFolders(page, levers, now), levers),
    data: {
      kind: "empty_folders",
      days,
      ...pageData(page),
      notes: levers.notes,
      items: page.items.map((r) => ({ id: r.id, title: r.title, parent: r.parent })),
    },
  };
}

/** Counts for all four, with a few names each. Cheap on purpose: it is the first call, so the model can choose what to open. */
async function overview(userId: string, levers: HygieneLevers, scope: IdScope, reach: HygieneReach, now: Date): Promise<HygieneResult> {
  const [tabs, orphanRows, candidates, emptyRows] = await Promise.all([
    staleTabRows(userId, levers, scope, reach, now),
    findOrphanNotes(userId, cutoffFor(now, daysFor("orphans", levers)), reach.allowedIds),
    findDuplicateCandidates(userId, scope),
    findEmptyFolders(userId, cutoffFor(now, daysFor("empty_folders", levers)), scope),
  ]);
  const orphanRanked = rankByNeglect(orphanRows);
  const emptyRanked = rankByNeglect(emptyRows);
  const groups = groupDuplicates(candidates);
  const counts = {
    staleTabs: tabs.length,
    orphans: orphanRanked.length,
    duplicateGroups: groups.length,
    emptyFolders: emptyRanked.length,
    staleDays: daysFor("stale_tabs", levers),
    orphanDays: daysFor("orphans", levers),
    emptyDays: daysFor("empty_folders", levers),
  };
  const first = (titles: readonly string[]) => titles.slice(0, OVERVIEW_EXAMPLES);
  return {
    refused: false,
    text: withLeverNotes(
      describeOverview(counts, {
        staleTabs: first(tabs.map((r) => r.title)),
        orphans: first(orphanRanked.map((r) => r.title)),
        duplicates: first(groups.map((g) => g.items[0].title)),
        emptyFolders: first(emptyRanked.map((r) => r.title)),
      }),
      levers
    ),
    data: { kind: "overview", notes: levers.notes, ...counts },
  };
}
