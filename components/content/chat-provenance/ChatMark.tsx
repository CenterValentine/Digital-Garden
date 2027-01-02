import type { ComponentType } from "react";
// One small module each. The package's root would do, but this file is in the
// breadcrumb of every note and must not wait on a 60-provider index.
import ClaudeMark from "@lobehub/icons/es/Claude/components/Mono";
import CodexMark from "@lobehub/icons/es/Codex/components/Mono";
import GeminiMark from "@lobehub/icons/es/Gemini/components/Mono";
import OpenAIMark from "@lobehub/icons/es/OpenAI/components/Mono";
import type { ChatBrand } from "@/lib/domain/chat-provenance/view-pure";
// Every chat-provenance surface (chip, toolbar mark, menu, Links, Details) draws a
// ChatMark, so the stylesheet loads here, once, whenever any of them does.
import "./chat-provenance.css";

const LOGO: Partial<Record<ChatBrand, ComponentType<{ size?: number | string }>>> = {
  chatgpt: OpenAIMark,
  claude: ClaudeMark,
  codex: CodexMark,
  gemini: GeminiMark,
};

/** For an app we cannot name: a spark, not somebody's logo. */
const UNKNOWN_APP = "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z";

/** The app's own logo in its tinted disc. Decorative: the name is always said in words next to it. */
export function ChatMark({ brand, glyph = 11 }: { brand: ChatBrand; glyph?: number }) {
  const Logo = LOGO[brand];
  return <span className="dg-chat-mark" aria-hidden="true">{Logo ? <Logo size={glyph} /> : <ChatGlyph path={UNKNOWN_APP} size={glyph} />}</span>;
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
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
  close: "M18 6 6 18M6 6l12 12",
  chevronDown: "m6 9 6 6 6-6",
} as const;
