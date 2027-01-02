export const FLASHCARD_QUICK_ADD_EVENT = "dg:flashcards-quick-add";
export const FLASHCARD_VIEW_SOURCE_EVENT = "dg:flashcards-view-source";
export const FLASHCARD_CHANGED_EVENT = "dg:flashcards-changed";
/**
 * Review the cards made on or under a folder (Folder Studio's "Review
 * existing"). Handled by FlashcardSelectionLauncher, which the extension
 * always mounts, so it works from any rail tab.
 */
export const FLASHCARD_REVIEW_FOLDER_EVENT = "dg:flashcards-review-folder";

export interface FlashcardReviewFolderEventDetail {
  folderId: string;
}

/** Same ceiling the Flashcards panel's Play uses for one review session. */
export const FLASHCARD_REVIEW_SESSION_LIMIT = 2000;

export interface FlashcardViewSourceEventDetail {
  sourceContentId: string;
  sourceTitle?: string | null;
}
