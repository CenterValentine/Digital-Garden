/**
 * `/open/<uuid>/w/<workspace>`: the launcher for an item that belongs in a
 * particular workspace or workbench (`<workspace>` is its UUID, or `main`).
 * Everything else is `/open/<uuid>`: the same checks, the same nothing-revealed
 * rule. The workspace segment is validated here and checked for existence only by
 * the workspace itself, which treats one that is gone as Main.
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { normalizeContentId, normalizeWorkspaceRef } from "@/lib/domain/content/open-link";
import { OpenFor } from "../../OpenFor";

export const metadata: Metadata = {
  title: "Opening in Digital Garden",
  robots: { index: false, follow: false },
};

interface Params {
  params: Promise<{ id: string; workspaceId: string }>;
}

export default async function OpenInWorkspacePage({ params }: Params) {
  const { id: rawId, workspaceId: rawWorkspace } = await params;
  const contentId = normalizeContentId(rawId);
  const workspace = normalizeWorkspaceRef(rawWorkspace);
  if (!contentId || !workspace) notFound();

  return <OpenFor contentId={contentId} workspace={workspace} />;
}
