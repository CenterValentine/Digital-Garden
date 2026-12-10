/**
 * Research paper tool metadata (client-safe) — RESEARCH-READER-PLAN.md §8.
 *
 * User-configurable, like the database tools: each is a real reach into
 * outside sources (rate limits, the user's keys) or into their tree, so it
 * gets an opt-out. NO server imports here.
 *
 * The family is "papers", not "research": `hasResearchTools` in the system
 * prompt already names the web research run.
 */

export const PAPER_TOOL_IDS = [
  "search_papers",
  "get_paper",
  "read_paper_text",
  "list_paper_connections",
  "add_paper",
  "search_saved_papers",
] as const;

export type PaperToolId = (typeof PAPER_TOOL_IDS)[number];

export const PAPER_TOOL_METADATA: Record<PaperToolId, { name: string; description: string }> = {
  search_papers: {
    name: "Search Papers",
    description:
      "Search the scholarly sources (OpenAlex, Semantic Scholar, Crossref, PubMed, arXiv… by scope) for papers, preprints, trials and books. Uses your keys from Settings → Reader when you've connected them.",
  },
  get_paper: {
    name: "Get Paper",
    description: "Look up one paper by DOI, arXiv id, PubMed id, citation or a saved paper in your tree: metadata, abstract, where to read it.",
  },
  read_paper_text: {
    name: "Read Paper Text",
    description: "Read a paper's open full text (Europe PMC / PubMed Central, arXiv) section by section. Fetched on demand, never stored.",
  },
  list_paper_connections: {
    name: "List Paper Connections",
    description: "A paper's references, the papers that cite it, and related papers.",
  },
  search_saved_papers: {
    name: "Search Saved Papers",
    description: "Find the passages in papers you've saved (a folder, or your whole library) that answer a question, so the AI can answer from them and cite them.",
  },
  add_paper: {
    name: "Add Paper",
    description: "Add a paper to a folder in your tree — a stored PDF when its licence allows, otherwise a link read on demand.",
  },
};
