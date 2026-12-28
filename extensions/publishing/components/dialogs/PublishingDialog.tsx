/**
 * Shared shell primitive for publishing dialogs.
 *
 * Consolidates the backdrop + panel + header + close-button pattern that
 * was previously duplicated across the publishing dialogs.
 */

"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/core/utils";
import type { FormEventHandler, ReactNode } from "react";

type PublishingDialogSize = "sm" | "md" | "lg";

const SIZE_CLASS: Record<PublishingDialogSize, string> = {
  sm: "max-w-sm",
  md: "max-w-md",
  lg: "max-w-lg",
};

interface PublishingDialogProps {
  /** Heading text or node shown in the dialog header. */
  title: ReactNode;
  /** Optional icon rendered before the title (e.g. status indicator). */
  titleIcon?: ReactNode;
  /** Invoked on backdrop click or close-button click. */
  onClose: () => void;
  /** Hide the X close button (e.g. for confirmation flows with a footer
   *  Cancel button instead). Defaults to true. */
  showCloseButton?: boolean;
  /** Panel max-width. Defaults to "sm". */
  size?: PublishingDialogSize;
  /** If provided, the panel renders as a <form> with this submit handler. */
  onSubmit?: FormEventHandler<HTMLFormElement>;
  /** Dialog body — caller is responsible for body padding (typically px-4 py-3). */
  children: ReactNode;
}

export function PublishingDialog({
  title,
  titleIcon,
  onClose,
  showCloseButton = true,
  size = "sm",
  onSubmit,
  children,
}: PublishingDialogProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const panelClasses = cn(
    "relative z-10 w-full mx-4 rounded-xl surface-overlay border border-(--edge) shadow-2xl",
    SIZE_CLASS[size],
  );

  const header = (
    <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-(--edge)">
      <div className="flex items-center gap-2">
        {titleIcon}
        <span className="text-sm font-medium text-ink">{title}</span>
      </div>
      {showCloseButton && (
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-ink-muted hover:text-ink transition-colors"
          aria-label="Close dialog"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );

  // Portaled: a sidebar is a transformed ancestor, so a fixed child would be
  // sized to the sidebar instead of the window.
  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        /* theme-exempt: a scrim dims the page in every palette */
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      {onSubmit ? (
        <form onSubmit={onSubmit} className={panelClasses}>
          {header}
          {children}
        </form>
      ) : (
        <div className={panelClasses}>
          {header}
          {children}
        </div>
      )}
    </div>,
    document.body,
  );
}
