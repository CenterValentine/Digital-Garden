"use client";

import { useEffect, useState } from "react";

export const UUID_LIKE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Title of a content node the user can open, for cards that only hold an
 * id (the approval card shows what the model passed — an id is honest but
 * unreadable). Empty until fetched; falls back to nothing on error.
 */
export function useNodeTitle(id: string | undefined): string | null {
  // State keyed by the id it belongs to, so a changed id reads as "not
  // fetched" without a synchronous reset inside the effect.
  const [fetched, setFetched] = useState<{ id: string; title: string } | null>(null);
  const valid = !!id && UUID_LIKE.test(id);
  useEffect(() => {
    if (!valid || !id) return;
    let cancelled = false;
    fetch(`/api/content/content/${id}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const t = json?.data?.title ?? json?.data?.node?.title ?? json?.title;
        if (!cancelled && typeof t === "string") setFetched({ id, title: t });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, valid]);
  return valid && fetched && fetched.id === id ? fetched.title : null;
}
