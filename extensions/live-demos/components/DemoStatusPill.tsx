"use client";

const STYLES: Record<string, { label: string; dot: string }> = {
  draft: { label: "Draft", dot: "bg-zinc-400" },
  live: { label: "Live", dot: "bg-emerald-500" },
  paused: { label: "Paused", dot: "bg-amber-500" },
  expired: { label: "Expired", dot: "bg-red-500" },
};

export function DemoStatusPill({ status }: { status: string }) {
  const style = STYLES[status] ?? STYLES.draft;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs font-medium">
      <span className={`h-2 w-2 rounded-full ${style.dot}`} aria-hidden />
      {style.label}
    </span>
  );
}
