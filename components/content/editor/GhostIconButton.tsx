"use client";

/** The quiet icon button in the header of a block that windows other content. */
export function GhostIconButton({
  label,
  onClick,
  onMouseEnter,
  onMouseLeave,
  className,
  buttonRef,
  disabled,
  children,
}: {
  label: string;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  className?: string;
  buttonRef?: React.Ref<HTMLButtonElement>;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      // preventDefault on mousedown keeps the host ProseMirror editor
      // from stealing focus when a header control is clicked — the same
      // rule every BubbleMenu button follows.
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={onClick}
      className={`inline-flex h-6 w-6 items-center justify-center rounded text-gray-500 dark:text-gray-400 ${
        disabled
          ? "opacity-40 cursor-default"
          : "hover:bg-black/5 dark:hover:bg-white/10"
      } ${className ?? ""}`}
    >
      {children}
    </button>
  );
}
