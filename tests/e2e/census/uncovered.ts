/**
 * Page routes the census does NOT measure yet, each with the reason.
 *
 * This list may only shrink. The coverage gate fails when a page route is in
 * neither `states.ts` nor here, and also when an entry here is stale (its
 * route is gone, or the census now covers it).
 */
export const UNCOVERED_ROUTES: Record<string, string> = {
  // Published site and marketing: out of round 1 (THEMES-PLAN.md → Later).
  "": "Host-dispatched landing (personal site / Thinketh apex); published site is out of round 1",
  "(public)/[...path]": "Published tenant site; out of round 1",
  "(public)/demo": "Published-site demo; out of round 1",
  "platform/about": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/as-a-man-thinketh": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/community": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/contact": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/docs": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/guides": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/help": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/models": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/pricing": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/privacy": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/status": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "platform/terms": "Thinketh marketing (apex-host only, own stylesheet); THINKETH-REBRAND-PLAN",
  "u/[slug]": "Public profile page; published site is out of round 1",
  "u/[slug]/[...path]": "Public profile subpages; published site is out of round 1",
  "preview/[token]/[[...path]]": "A published-site draft preview (needs a token); published site is out of round 1",
  "share/[id]": "Public share view; needs a share-link fixture",
  "shared/[id]": "Public shared view; needs a share-link fixture",

  // Owner-only: needs a second census user with the owner role.
  "(authenticated)/admin": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/ai-runs": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/ai-runs/[conversationId]": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/audit-logs": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/chat-links": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/collab-doc": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/content": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/content/[id]": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/email": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/live-demos": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/thinketh": "Owner-only; needs an owner census fixture",
  "(authenticated)/admin/users": "Owner-only; needs an owner census fixture",
  "(authenticated)/settings/garden-canvas": "Owner-only while garden.access is owner (404 for the census user); measure it when the garden opens to everyone",

  // Need fixture data the census doesn't create yet.
  "(authenticated)/content/visualization/[id]/fullscreen": "Needs a visualization fixture",
  "extension-overlay/external/[id]": "Needs an external (bookmark) fixture",
  "approve/[id]": "Needs a pending MCP approval fixture",
  "oauth/authorize": "Needs an OAuth client + request fixture",
  "open/[id]": "Launcher that hands off to the desktop app; nothing to read",
  "open/[id]/w/[workspaceId]": "Same launcher as open/[id], naming a workspace; nothing to read",

  // Not product UI.
  "(authenticated)/editor/playground/v1": "Developer playground",
  "third-party-showcase": "Third-party component gallery, not product UI",
  "third-party-showcase/preview/fireworksBackground": "Third-party component gallery, not product UI",
  "third-party-showcase/preview/gradientBackground": "Third-party component gallery, not product UI",
  "third-party-showcase/preview/gravityStarsBackground": "Third-party component gallery, not product UI",
  "third-party-showcase/preview/hexagonBackground": "Third-party component gallery, not product UI",
  "third-party-showcase/preview/holeBackground": "Third-party component gallery, not product UI",
};

/** Route-group prefixes that are never product UI (synthetic test fixtures). */
export const IGNORED_ROUTE_PREFIXES = ["(test)/"];
