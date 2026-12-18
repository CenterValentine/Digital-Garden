/**
 * The launcher: `/open/<uuid>` (MCP-APPS-PLAN §1.1, D2, D15).
 *
 * Tries the desktop app first, then continues in the web workspace. It reveals
 * nothing about the item: no title, type or existence before the workspace itself
 * loads (which requires sign-in). A signed-in visitor learns only whether the item
 * is in THIS account, so a link from the wrong account says so instead of failing
 * as a bare "not found"; the answer is the same for "someone else's" and "no such
 * item", so it leaks no existence either.
 *
 * Not a protected prefix in proxy.ts on purpose: handing off to the desktop app
 * needs no browser session (the app has its own).
 *
 * A top-level `open/` segment shadows a published page at `/open/…` (the same is
 * true of `/f`, `/u`, `/share`); a non-UUID here is a 404.
 */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { OpenFor } from "./OpenFor";

export const metadata: Metadata = {
  title: "Opening in Digital Garden",
  robots: { index: false, follow: false },
};

interface Params {
  params: Promise<{ id: string }>;
}

export default async function OpenPage({ params }: Params) {
  const { id: raw } = await params;
  const contentId = normalizeContentId(raw);
  if (!contentId) notFound();

  // No workspace named: Main (see /open/<id>/w/<workspace> for the other form).
  return <OpenFor contentId={contentId} workspace={null} />;
}
