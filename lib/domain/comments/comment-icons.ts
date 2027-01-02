import { createLucideIcon } from "lucide-react";

/**
 * The comment icons: a sticky note, never a speech bubble. Bubbles mean chats
 * and messages here, and the Comments tab sits beside AI Chat in the sidebar.
 *
 * Lucide's StickyNote folds at the top right, which next to the Context tab's
 * page icon reads as a second document. This one folds at the bottom.
 */
const NOTE_PATH =
  "M21 15V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10z M21 15h-4a2 2 0 0 0-2 2v4";

/** The plain icon as one path, for the sidebar rail, which draws raw paths. */
export const COMMENT_ICON_PATH = `${NOTE_PATH} M7.5 8h9 M7.5 12h5`;

export const CommentIcon = createLucideIcon("comment-note", [
  ["path", { d: COMMENT_ICON_PATH, key: "note" }],
]);

export const AddCommentIcon = createLucideIcon("comment-note-plus", [
  ["path", { d: `${NOTE_PATH} M12 7v6 M9 10h6`, key: "note" }],
]);
