/**
 * A Live Demo never sits inside another Live Demo, by any route (owner,
 * 2026-12-05): create, move, drag, Finder sync, or moving a folder that
 * holds a demo. A demo inside a demo is never published (it is a resource of
 * the outer one), so allowing it would only make a site that silently isn't.
 *
 * This file is the rule and the "+ New" filter (pure); `demo-nesting.server.ts`
 * reads the tree. Pinned by `pnpm demos:host:check`.
 */

export const DEMO_CONTENT_TYPE = "demo";

export const DEMO_NESTING_MESSAGE =
  "A Live Demo can't go inside another Live Demo. Put it beside the demo instead.";

/**
 * Would this placement put a demo inside a demo?
 * - `targetInsideDemo`: the new parent is a demo or sits inside one.
 * - `movingContainsDemo`: the item being placed is a demo or holds one.
 */
export function wouldNestDemo(input: { targetInsideDemo: boolean; movingContainsDemo: boolean }): boolean {
  return input.targetInsideDemo && input.movingContainsDemo;
}

/**
 * "+ New" entries hidden inside a demo (owner, 2026-12-05). A demo holds a
 * website and the resources it uses; people, books and generated AI images
 * don't belong there. Image FILES do (uploads stay).
 */
export const CREATE_IDS_HIDDEN_INSIDE_DEMO = new Set<string>([
  "add-people-target", // Person / Group
  "new-reader", // Reader (extension menu: Library, books, scriptures)
  "new-ai-image", // AI → Image Generation
  "live-demos-new", // Live Demo… (never a demo inside a demo)
]);

function hiddenInsideDemo(id: string): boolean {
  return CREATE_IDS_HIDDEN_INSIDE_DEMO.has(id);
}

/**
 * Remove the hidden entries, recursively. A submenu left empty disappears
 * too (AI holds only Image Generation today). Generic over the menu's item
 * shape, so it works on core and extension items alike.
 */
export function filterCreateMenuInsideDemo<T extends { id: string; submenu?: T[] }>(items: T[]): T[] {
  const out: T[] = [];
  for (const item of items) {
    if (hiddenInsideDemo(item.id)) continue;
    if (item.submenu) {
      const submenu = filterCreateMenuInsideDemo(item.submenu);
      if (submenu.length === 0) continue;
      out.push({ ...item, submenu });
    } else {
      out.push(item);
    }
  }
  return out;
}
