/**
 * `/open/<uuid>/w/<workspace>/web`: straight to the web workspace, in that
 * workspace, never the desktop app (the workspace-aware sibling of
 * `/open/<uuid>/web`).
 *
 * A plain redirect that reads nothing: the only place it can send anyone is
 * `/content?content=<uuid>&workspace=<ref>&arrange=1` on THIS site, built from two
 * validated values. A non-UUID, or a workspace that is neither a UUID nor `main`,
 * is a 404.
 */

import { notFound } from "next/navigation";
import { normalizeContentId, normalizeWorkspaceRef, workspacePathFor } from "@/lib/domain/content/open-link";

export function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; workspaceId: string }> },
): Promise<Response> {
  return params.then(({ id: rawId, workspaceId: rawWorkspace }) => {
    const contentId = normalizeContentId(rawId);
    const workspace = normalizeWorkspaceRef(rawWorkspace);
    if (!contentId || !workspace) notFound();
    // A relative Location, as the sibling route: it resolves against whatever
    // host the client reached.
    return new Response(null, {
      status: 307,
      headers: { Location: workspacePathFor(contentId, workspace), "Cache-Control": "no-store" },
    });
  });
}
