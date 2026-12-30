/**
 * A theme preview's address. The token in it is the permission to see the
 * draft, so it is kept out of error messages.
 */
export const previewPath = (token: string) => `/preview/${token}`;

export const redactPreviewTokens = (text: string) => text.replace(/\/preview\/[A-Za-z0-9_-]{16,}/g, "/preview/…");
