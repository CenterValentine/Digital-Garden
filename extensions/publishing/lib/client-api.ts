"use client";

import type { PublishItemSummary } from "../state/publish-store";

// Typed wrappers around the publishing API routes.
// All routes under /api/publishing/ (created in R0).

export async function fetchLinkedPublicItems(
  contentNodeId: string
): Promise<PublishItemSummary[]> {
  const res = await fetch(
    `/api/publishing/items?contentNodeId=${encodeURIComponent(contentNodeId)}`
  );
  if (!res.ok) throw new Error(`Failed to load public items: ${res.status}`);
  return res.json();
}

export async function publishItem(
  publicItemId: string,
  opts?: { note?: string }
): Promise<void> {
  const res = await fetch(`/api/publishing/items/${publicItemId}/publish`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts ?? {}),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? `Publish failed: ${res.status}`);
  }
}

export async function unpublishItem(publicItemId: string): Promise<void> {
  const res = await fetch(`/api/publishing/items/${publicItemId}/unpublish`, {
    method: "POST",
  });
  if (!res.ok) throw new Error(`Unpublish failed: ${res.status}`);
}

export async function scheduleItem(
  publicItemId: string,
  scheduledFor: string
): Promise<void> {
  const res = await fetch(`/api/publishing/items/${publicItemId}/schedule`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scheduledFor }),
  });
  if (!res.ok) throw new Error(`Schedule failed: ${res.status}`);
}

export async function archiveItem(publicItemId: string): Promise<void> {
  const res = await fetch(`/api/publishing/items/${publicItemId}/archive`, {
    method: "POST",
  });
  if (!res.ok) throw new Error(`Archive failed: ${res.status}`);
}

export async function deleteItem(publicItemId: string): Promise<void> {
  const res = await fetch(`/api/publishing/items/${publicItemId}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(`Delete failed: ${res.status}`);
}

/**
 * Patch publicTitle, slug, and/or pathId on a PublicItem. Backend
 * validates ownership, the address and the section. `redirected` says whether
 * a live article's old address now leads to it (null: it had none to keep).
 */
export async function updatePublicItem(
  publicItemId: string,
  body: {
    publicTitle?: string;
    slug?: string;
    pathId?: string;
    introduction?: string;
    publicTags?: string[];
  },
): Promise<{ redirected: boolean | null }> {
  const res = await fetch(`/api/publishing/items/${publicItemId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { error?: string }).error ?? `Update failed: ${res.status}`,
    );
  }
  return res.json();
}

export async function validateItem(
  publicItemId: string
): Promise<{ status: string; issues: unknown[] }> {
  const res = await fetch(`/api/publishing/items/${publicItemId}/validate`, {
    method: "POST",
  });
  if (!res.ok) throw new Error(`Validation failed: ${res.status}`);
  return res.json();
}

/** An address as people read it: no scheme. */
export function displayAddress(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

/** A full link. Addresses are root-relative on a single-site install. */
export function absoluteAddress(url: string): string {
  return new URL(url, window.location.origin).href;
}

/** A section to create on the way to another one. */
export interface NewSectionBody {
  slug: string;
  title: string;
}

/**
 * Create a section on a site, or inside another section. Missing sections on
 * the way (`within`, outermost first) are created with it. Returns its id.
 */
export async function createSection(body: {
  title: string;
  slug: string;
  tenantId: string;
  parentId?: string | null;
  within?: NewSectionBody[];
  description?: string;
}): Promise<string> {
  const res = await fetch("/api/publishing/paths", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok || !data.id) throw new Error(data.error ?? "The section couldn't be created.");
  return data.id;
}

/** Create the missing sections of a location, outermost first. Returns the innermost one's id. */
export function createMissingSections(
  tenantId: string,
  parentId: string | null,
  sections: NewSectionBody[],
): Promise<string> {
  const { slug, title } = sections[sections.length - 1];
  return createSection({ tenantId, parentId, slug, title, within: sections.slice(0, -1) });
}

/**
 * Check an item, then publish it if nothing is wrong. "warnings" and "blocked"
 * leave it unpublished with the issues saved on it, for PrePublishDialog.
 */
export async function validateAndPublish(
  publicItemId: string,
): Promise<"published" | "warnings" | "blocked"> {
  const { status } = await validateItem(publicItemId);
  if (status === "warnings" || status === "blocked") return status;
  await publishItem(publicItemId);
  return "published";
}

/** Whether a visitor can open it. Null when that couldn't be checked. */
export async function checkReachable(publicItemId: string): Promise<boolean | null> {
  try {
    const res = await fetch(`/api/publishing/items/${publicItemId}/reachable`);
    if (!res.ok) return null;
    return ((await res.json()) as { reachable: boolean | null }).reachable;
  } catch {
    return null;
  }
}

/**
 * Edit a section. `redirected` says whether its old address, and every address
 * under it, now leads to the new one (null: the address didn't change).
 */
export async function updatePublicPath(
  id: string,
  body: {
    title?: string;
    slug?: string;
    /** Move it inside this section, or to the top of its site (null). */
    parentId?: string | null;
    within?: NewSectionBody[];
    description?: string | null;
    icon?: string | null;
  },
): Promise<{ redirected: boolean | null }> {
  const res = await fetch(`/api/publishing/paths/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? `Update failed: ${res.status}`);
  }
  return res.json();
}

export async function deletePublicPath(id: string): Promise<void> {
  const res = await fetch(`/api/publishing/paths/${id}`, { method: "DELETE" });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? `Delete failed: ${res.status}`);
  }
}

export async function createPublicItem(body: {
  contentNodeId: string;
  pathId: string;
  payloadType: string;
  slug: string;
  publicTitle?: string;
  introduction?: string;
  publicTags?: string[];
}): Promise<{ id: string }> {
  const res = await fetch("/api/publishing/items", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? `Create failed: ${res.status}`);
  }
  return res.json();
}
