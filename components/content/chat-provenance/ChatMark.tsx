import { VENDOR_MARK_PATH } from "@/lib/domain/chat-provenance/view-pure";
import type { ChatVendor } from "@/lib/domain/chat-provenance/identity-pure";
// Every chat-provenance surface (chip, toolbar mark, menu, Details) draws a
// ChatMark, so the stylesheet loads here, once, whenever any of them does.
import "./chat-provenance.css";

/** The vendor's mark in its tinted disc. Decorative: the name is always said in words next to it. */
export function ChatMark({ vendor, glyph = 11 }: { vendor: ChatVendor; glyph?: number }) {
  return (
    <span className="dg-chat-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" width={glyph} height={glyph} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={VENDOR_MARK_PATH[vendor]} />
      </svg>
    </span>
  );
}

export function ChatGlyph({ path, size = 13 }: { path: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/** Lucide paths for the few glyphs the menu uses, so the file needs no icon import. */
export const GLYPH = {
  up: "M7 7h10v10M7 17 17 7",
  eye: "M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  chevronDown: "m6 9 6 6 6-6",
} as const;
