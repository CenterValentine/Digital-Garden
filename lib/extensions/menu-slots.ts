/**
 * Ids of core "+ New" submenus an extension's create item may join
 * (`ExtensionCreateMenuItem.parentMenuId`). A leaf module on purpose: both the
 * menu builder and extension runtimes import it, and neither may import the
 * other (extension runtimes load inside the registry the menu reads).
 */

/** + New → Code: Code Snippet, HTML Document, Live Demo… */
export const CODE_SUBMENU_ID = "new-code-menu";
