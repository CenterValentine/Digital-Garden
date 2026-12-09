/**
 * Tree → site paths: which garden items a Live Demo publishes, and at what URL.
 *
 * The tree IS the site (product principle 1): an item's title is its file
 * name and folders are directories. Only HTML, code and file items publish.
 * Everything else under the demo (databases, workflows, notes such as the
 * charter, chats) is a RESOURCE the gateway may use. Resources are listed,
 * never served.
 *
 * Pure — no Prisma, no React. Pinned by `pnpm demos:host:check`.
 */

import { DEMO_ACTIONS_FILE } from "./actions";

export type DemoFileKind = "html" | "code" | "file";

export interface DemoTreeNode {
  id: string;
  parentId: string | null;
  title: string;
  contentType: string;
  /** CodePayload.language, for code items whose title has no extension. */
  codeLanguage?: string | null;
  /** FilePayload.fileName, for uploads whose title has no extension. */
  fileName?: string | null;
}

export interface DemoPublishEntry {
  path: string;
  nodeId: string;
  kind: DemoFileKind;
}

export interface DemoPathProblem {
  nodeId: string;
  title: string;
  reason: string;
}

export interface DemoPathCollision {
  path: string;
  nodeIds: string[];
}

export interface DemoPathPlan {
  entries: DemoPublishEntry[];
  /** Resources and unsupported items: never published, shown as "not published". */
  skipped: DemoPathProblem[];
  /** Names that can't be URLs. Blocks publishing. */
  invalid: DemoPathProblem[];
  /** Two items that would publish at the same path. Blocks publishing. */
  collisions: DemoPathCollision[];
}

const MAX_DEPTH = 32;

const CODE_EXTENSIONS: Record<string, string> = {
  css: "css",
  javascript: "js",
  js: "js",
  json: "json",
  html: "html",
  xml: "xml",
  svg: "svg",
  markdown: "md",
  text: "txt",
  plaintext: "txt",
  typescript: "ts",
  tsx: "tsx",
  jsx: "jsx",
};

const RESOURCE_REASONS: Record<string, string> = {
  note: "Notes aren't published. Use them for the charter or a README.",
  data: "Databases aren't published. The demo can read and write them through the gateway.",
  workflow: "Workflows aren't published. The demo can run them through the gateway.",
  chat: "Chats aren't published.",
  external: "Links aren't published.",
  visualization: "Diagrams aren't published. Export one as SVG or PNG to use it.",
  shortcut: "Shortcuts aren't published. Put the file itself in the demo.",
  template: "Templates aren't published.",
  demo: "A Live Demo inside a Live Demo isn't published.",
};

function hasExtension(name: string): boolean {
  return /\.[a-z0-9]{1,8}$/i.test(name);
}

/** Why `name` can't be one URL path segment, or null when it can. */
export function demoSegmentProblem(name: string): string | null {
  if (!name.trim()) return "The name is empty.";
  if (name !== name.trim()) return "The name starts or ends with a space.";
  if (name.includes("/") || name.includes("\\")) return "The name contains a slash.";
  if (name === "." || name === "..") return "The name can't be \".\" or \"..\".";
  if (/[\u0000-\u001f\u007f]/.test(name)) return "The name contains a control character.";
  if (name.length > 255) return "The name is longer than 255 characters.";
  return null;
}

/** The file name an item publishes as, before validation. */
export function demoFileName(node: DemoTreeNode, kind: DemoFileKind): string {
  const title = node.title;
  if (kind === "html") return /\.html?$/i.test(title) ? title : `${title}.html`;
  if (kind === "code") {
    if (hasExtension(title)) return title;
    const ext = CODE_EXTENSIONS[(node.codeLanguage ?? "").toLowerCase()] ?? "txt";
    return `${title}.${ext}`;
  }
  if (hasExtension(title)) return title;
  const fromUpload = node.fileName?.match(/\.([a-z0-9]{1,8})$/i)?.[1];
  return fromUpload ? `${title}.${fromUpload}` : title;
}

function fileKind(contentType: string): DemoFileKind | null {
  if (contentType === "html") return "html";
  if (contentType === "code") return "code";
  if (contentType === "file") return "file";
  return null;
}

/**
 * Plan the site for the subtree under `rootId`. `nodes` may include the root
 * and anything else; only descendants are considered, and callers pass live
 * (non-deleted) rows only.
 */
export function planDemoPaths(rootId: string, nodes: DemoTreeNode[]): DemoPathPlan {
  const children = new Map<string, DemoTreeNode[]>();
  for (const node of nodes) {
    if (!node.parentId || node.id === rootId) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node);
    children.set(node.parentId, list);
  }

  const plan: DemoPathPlan = { entries: [], skipped: [], invalid: [], collisions: [] };
  const byPath = new Map<string, string[]>();
  const visited = new Set<string>([rootId]);

  const walk = (parentId: string, prefix: string, depth: number) => {
    for (const node of children.get(parentId) ?? []) {
      if (visited.has(node.id)) continue;
      visited.add(node.id);

      if (node.contentType === "folder") {
        const problem = demoSegmentProblem(node.title);
        if (problem) {
          plan.invalid.push({ nodeId: node.id, title: node.title, reason: problem });
          continue;
        }
        if (depth >= MAX_DEPTH) {
          plan.invalid.push({ nodeId: node.id, title: node.title, reason: "Folders are nested too deeply." });
          continue;
        }
        walk(node.id, `${prefix}${node.title}/`, depth + 1);
        continue;
      }

      const kind = fileKind(node.contentType);
      if (!kind) {
        plan.skipped.push({
          nodeId: node.id,
          title: node.title,
          reason: RESOURCE_REASONS[node.contentType] ?? "This kind of item isn't published.",
        });
        continue;
      }

      const name = demoFileName(node, kind);
      // The gateway's declarations (L3) are the garden's, never the site's.
      if (prefix === "" && name === DEMO_ACTIONS_FILE) {
        plan.skipped.push({ nodeId: node.id, title: node.title, reason: "The demo's actions file isn't published; its actions go live with each release." });
        continue;
      }
      const problem = demoSegmentProblem(name);
      if (problem) {
        plan.invalid.push({ nodeId: node.id, title: node.title, reason: problem });
        continue;
      }
      const path = `${prefix}${name}`;
      const ids = byPath.get(path) ?? [];
      ids.push(node.id);
      byPath.set(path, ids);
      if (ids.length === 1) plan.entries.push({ path, nodeId: node.id, kind });
    }
  };

  walk(rootId, "", 0);

  for (const [path, nodeIds] of byPath) {
    if (nodeIds.length > 1) plan.collisions.push({ path, nodeIds });
  }
  plan.entries.sort((a, b) => a.path.localeCompare(b.path));
  return plan;
}
