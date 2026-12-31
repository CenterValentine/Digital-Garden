/**
 * MCP token capabilities — the PURE vocabulary (MCP-DATABASE-REACH-PLAN §4).
 *
 * One grant per write family, so a token can be as narrow as "read, plus
 * fill this one ledger". Chats are their own grant because folder roots
 * cannot scope them. No server imports: the gate loads this file.
 */

export const MCP_CAPABILITIES = [
  "garden:read",
  "garden:read-chats",
  "garden:write-rows",
  "garden:delete-rows",
  "garden:write-files",
  // Changing a database's columns is a different consent from filling its
  // cells (MCP-CHARTERS-AND-SCHEMA-PLAN D1): a token minted to "fill this one
  // ledger" must not gain it silently, so it is its own grant.
  "garden:write-schema",
  // Renaming and deleting columns are ISOLATED from ordinary column writing
  // (owner directive 2026-12-01): their own tools AND their own grant, so a
  // token that may add columns cannot rename or delete one.
  "garden:rename-delete-columns",
  "garden:report-issues",
  // Rewriting a workspace's description (the line that says what it is for, which
  // every AI reads to keep related content together). It changes how the user's
  // work is presented and labelled, not their notes, so it is its own consent:
  // a token that may write notes cannot relabel a workspace until this is granted.
  "garden:write-workspaces",
  // Changing WHERE things live and what they are called: move, reorder, rename
  // (ORGANIZING-TOOLS-PLAN; one grant for the family, owner 2026-12-19). It adds
  // and deletes nothing, and every change comes back with the calls that undo it.
  "garden:organize",
  // Trash and restore are ISOLATED from organizing, as column and row deletes are
  // from their writes: a token that may tidy cannot throw anything away.
  "garden:trash",
  // Flashcard decks live in their own tables, not in folders, so folder roots
  // cannot scope them (as with chats): reading them is its own grant (#413),
  // and moving cards or decks is another (#414).
  "garden:read-flashcards",
  "garden:organize-flashcards",
  // Writing and deleting cards are apart, as with rows and columns.
  "garden:write-flashcards",
  "garden:delete-flashcards",
  // Live Demos (LIVE-DEMOS-PLAN §14.3): create demos, write their files,
  // publish / unpublish / extend. Publishing makes a site public, so it is
  // its own consent, apart from writing notes and code elsewhere.
  "garden:demos",
  // Running commands in a cloud workspace (LIVE-DEMOS-PLAN D16) starts a PAID
  // machine — a different consent from editing a demo's files, so a token that
  // may edit demos cannot spend money until this is granted too.
  "garden:demos-run",
  // The Mac app's Finder location (FILE-PROVIDER-SYNC-API.md D5). Read-only in Phase 1a;
  // verified from a Redis cache so Finder's polls never wake the database.
  "garden:sync",
  // n8n Flows (N8N-FOR-USERS-PLAN §0 step 6): an n8n workflow runs code on the
  // garden's home server and can call any service the user's n8n credentials
  // reach, so editing one is its own consent, apart from writing notes.
  "garden:workflows",
  // Published site themes (PUBLISHED-THEMES-PLAN §8). Publishing one changes what
  // every visitor sees, so it is its own consent, apart from writing notes.
  "garden:themes",
  // Quizzing the user on their due flashcards and recording the ratings THEY
  // give. It changes when cards come back, and decks are not folder items, so
  // it is its own consent (reads included).
  "garden:review-flashcards",
] as const;

export type McpCapability = (typeof MCP_CAPABILITIES)[number];

/** Every token can read; the rest are opt-in. */
export const DEFAULT_MCP_CAPABILITIES: readonly McpCapability[] = ["garden:read"];

export function isMcpCapability(value: unknown): value is McpCapability {
  return (
    typeof value === "string" && (MCP_CAPABILITIES as readonly string[]).includes(value)
  );
}

/**
 * Normalise a requested grant list: unknown entries are refused by name,
 * duplicates collapse, and `garden:read` is always present because every
 * other capability is meaningless without it.
 */
export interface McpCapabilitiesParse {
  ok: boolean;
  /** Always present; empty when not ok. */
  capabilities: McpCapability[];
  /** Present when not ok. (A flat shape: this tsconfig does not narrow unions on `ok`.) */
  reason?: string;
}

export function parseMcpCapabilities(raw: unknown): McpCapabilitiesParse {
  if (raw === undefined) return { ok: true, capabilities: [...DEFAULT_MCP_CAPABILITIES] };
  if (!Array.isArray(raw)) {
    return { ok: false, capabilities: [], reason: "capabilities must be a list" };
  }
  const out = new Set<McpCapability>(["garden:read"]);
  for (const entry of raw) {
    if (!isMcpCapability(entry)) {
      return { ok: false, capabilities: [], reason: `unknown capability "${String(entry)}"` };
    }
    out.add(entry);
  }
  return { ok: true, capabilities: MCP_CAPABILITIES.filter((c) => out.has(c)) };
}

/** Token string shape: `dgmcp_` + 48 hex. Distinct from `dgext_` and `dgwf_`. */
export const MCP_TOKEN_PREFIX = "dgmcp_";
export const MCP_TOKEN_PATTERN = /^dgmcp_[0-9a-f]{48}$/;
