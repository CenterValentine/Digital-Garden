/** The theme API as the screens see it. */
import type { listThemes, loadLinkTargets, readTheme } from "@/lib/domain/publishing/themes/server/store";
import type { ThemeImage } from "@/lib/domain/publishing/themes/server/images";

export type ThemeList = Awaited<ReturnType<typeof listThemes>>;
export type ThemeDetail = Awaited<ReturnType<typeof readTheme>>;
export type LinkTargets = Awaited<ReturnType<typeof loadLinkTargets>>;
export type { ThemeImage };

export class ThemeApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function themeApi<T>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const res = await fetch(`/api/publishing/themes${path}`, {
    method: init.method ?? (init.body || init.form ? "POST" : "GET"),
    ...(init.body ? { headers: { "content-type": "application/json" }, body: JSON.stringify(init.body) } : {}),
    ...(init.form ? { body: init.form } : {}),
  });
  const answer = (await res.json().catch(() => null)) as { success?: boolean; data?: T; error?: string } | null;
  if (!res.ok || !answer?.success) throw new ThemeApiError(answer?.error ?? "That didn't work. Try again.", res.status);
  return answer.data as T;
}

export const errorText = (error: unknown) => (error instanceof Error ? error.message : "That didn't work. Try again.");
