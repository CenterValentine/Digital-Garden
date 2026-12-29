/** Field and button classes for publishing forms. Colors come from the palette roles. */
export const labelCls = "mb-1 block text-xs font-medium text-ink";
export const fieldCls =
  "w-full rounded-md border border-(--edge) surface-base px-3 py-2 text-sm placeholder:text-ink-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive";
export const helpCls = "mt-1 text-xs text-ink-muted";
export const errorCls = "mt-1 text-xs text-ink-danger";
export const secondaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-md border border-(--edge) px-3 py-1.5 text-sm text-ink hover:bg-wash-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";
export const primaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-md bg-primary-fill px-3 py-1.5 text-sm font-medium text-primary-foreground hover:brightness-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";
export const dangerBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-md bg-destructive-fill px-3 py-1.5 text-sm font-medium text-destructive-foreground hover:brightness-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";
/** A text button inside a message: "Use /soil-2 instead". */
export const linkBtn =
  "rounded text-left text-xs font-medium text-ink-accent underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";
/** The wide dialogs that show the Location map beside the fields. Short enough to clear the app's top bar. */
export const mapDialogCls =
  "max-h-[calc(100dvh-8rem)] max-w-4xl overflow-y-auto surface-overlay";
