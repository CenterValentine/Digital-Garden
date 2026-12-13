import "server-only";

/**
 * "Last changed from …" in the Live Demo tab (plan L2b): where the demo's
 * files were last changed — Finder on the Mac, an AI over MCP, the garden's
 * own editor, or the cloud workspace. A `DemoEvent` row of kind "change"
 * (no migration); a burst from one source within a minute updates the same
 * row, so a Finder sync of 300 files writes one row, not 300.
 *
 * Never throws and never blocks the write it describes: callers schedule it
 * after the response.
 */

import { after } from "next/server";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { demoSyncContext } from "./sync-gate";
import { isDemoChangeSource, type DemoChangeSource } from "../lib/demo-settings";

const COALESCE_MS = 60_000;

async function record(demoId: string, source: DemoChangeSource, path: string | null): Promise<void> {
  const since = new Date(Date.now() - COALESCE_MS);
  const recent = await prisma.demoEvent.findFirst({
    where: { demoId, kind: "change", at: { gte: since } },
    orderBy: { at: "desc" },
    select: { id: true, reason: true },
  });
  if (recent && recent.reason === source) {
    await prisma.demoEvent.update({ where: { id: recent.id }, data: { at: new Date(), path: path?.slice(0, 512) ?? null } });
    return;
  }
  await prisma.demoEvent.create({
    data: { demoId, kind: "change", reason: source, path: path?.slice(0, 512) ?? null, outcome: "ok" },
  });
}

function schedule(work: () => Promise<void>): void {
  const run = async () => {
    try {
      await work();
    } catch (error) {
      logger.warn({ layer: "content", event: "demo_change:record_failed", summary: "couldn't record a demo change", error });
    }
  };
  try {
    after(run);
  } catch {
    // Outside a request (a script): just run it.
    void run();
  }
}

/** A change to a demo we already know (the AI tools, the workspace). */
export function noteDemoChange(demoId: string, source: DemoChangeSource, path?: string | null): void {
  schedule(() => record(demoId, source, path ?? null));
}

/**
 * A change to some garden item that MAY be inside a demo (Finder sync, the
 * garden's code editor). Resolves the enclosing demo after the response.
 */
export function noteNodeChange(nodeId: string | null | undefined, source: DemoChangeSource, name?: string | null): void {
  if (!nodeId) return;
  schedule(async () => {
    const ctx = await demoSyncContext(nodeId);
    if (!ctx) return;
    // `relativeDir` of a node is its folders below the demo root, and includes the node itself for folders.
    const path = [...ctx.relativeDir, ...(name ? [name] : [])].join("/") || null;
    await record(ctx.demoId, source, path);
  });
}

export interface DemoLastChange {
  source: DemoChangeSource;
  at: string;
  path: string | null;
}

export async function lastDemoChange(demoId: string): Promise<DemoLastChange | null> {
  const row = await prisma.demoEvent.findFirst({
    where: { demoId, kind: "change" },
    orderBy: { at: "desc" },
    select: { reason: true, at: true, path: true },
  });
  if (!row || !isDemoChangeSource(row.reason)) return null;
  return { source: row.reason, at: row.at.toISOString(), path: row.path };
}
