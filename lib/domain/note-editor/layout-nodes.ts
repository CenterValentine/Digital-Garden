/**
 * Columns and tabs, for the View's schema. The garden's own nodes can't be bundled
 * (their files bring the block registry and the app's stores), so these repeat them:
 * same names, attributes, defaults and HTML, which also lets a copied layout be pasted
 * between the two. `pnpm note-editor:check` fails if they drift apart.
 *
 * One difference, which is never stored: the parents are `isolating`, so Backspace
 * below a layout selects it. Otherwise it would pull the paragraph in as another column.
 */
import { mergeAttributes, Node } from "@tiptap/core";

const blockAttrs = (type: string) => ({
  blockId: {
    default: null,
    parseHTML: (el: Element) => el.getAttribute("data-block-id") || null,
    renderHTML: (attrs: Record<string, unknown>) => (attrs.blockId ? { "data-block-id": attrs.blockId } : {}),
  },
  blockType: { default: type, renderHTML: () => ({ "data-block-type": type }) },
});

/** A setting kept as text. */
const word = (name: string, data: string, fallback: string) => ({
  default: fallback,
  parseHTML: (el: Element) => el.getAttribute(data) || fallback,
  renderHTML: (attrs: Record<string, unknown>) => ({ [data]: attrs[name] }),
});
const number = (name: string, data: string, fallback: number) => ({
  default: fallback,
  parseHTML: (el: Element) => Number.parseInt(el.getAttribute(data) ?? "", 10) || fallback,
  renderHTML: (attrs: Record<string, unknown>) => ({ [data]: attrs[name] }),
});

const columnsAttrs = (type: string) => ({
  ...blockAttrs(type),
  columnCount: number("columnCount", "data-columns", 2),
  gapSize: word("gapSize", "data-gap", "medium"),
  columnBorder: word("columnBorder", "data-col-border", "subtle"),
  showContainer: {
    default: true,
    parseHTML: (el: Element) => el.getAttribute("data-show-container") !== "false",
    renderHTML: (attrs: Record<string, unknown>) => ({ "data-show-container": String(attrs.showContainer) }),
  },
});

const part = (name: string, className: string) =>
  Node.create({
    name,
    content: "block+",
    defining: true,
    isolating: true,
    parseHTML: () => [{ tag: `div.${className}` }],
    renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { class: className }), 0],
  });

const parent = (name: string, content: string, className: string, inner: string, attrs: () => Record<string, object>) =>
  Node.create({
    name,
    group: "block",
    content,
    defining: true,
    isolating: true,
    addAttributes: attrs,
    parseHTML: () => [{ tag: `div[data-block-type="${name}"]` }],
    renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { class: className }), ["div", { class: inner }, 0]],
  });

export const LAYOUT_NODES = [
  part("column", "block-column"),
  parent("columns", "column+", "block-columns", "block-columns-grid", () => ({
    ...columnsAttrs("columns"),
    showBackground: {
      default: true,
      parseHTML: (el: Element) => el.getAttribute("data-col-bg") !== "hidden",
      renderHTML: (attrs: Record<string, unknown>) => (attrs.showBackground ? {} : { "data-col-bg": "hidden" }),
    },
  })),
  part("blockColumn", "block-column-cell"),
  parent("blockColumns", "blockColumn+", "block-block-columns", "block-columns-grid", () => columnsAttrs("blockColumns")),
  part("tabPanel", "block-tab-panel").extend({ addAttributes: () => ({ label: word("label", "data-label", "Tab") }) }),
  parent("tabs", "tabPanel+", "block-tabs", "block-tabs-content", () => ({
    ...blockAttrs("tabs"),
    activeTab: number("activeTab", "data-active-tab", 0),
    tabStyle: word("tabStyle", "data-tab-style", "underline"),
    showContainer: {
      default: false,
      parseHTML: (el: Element) => el.getAttribute("data-show-container") === "true",
      renderHTML: (attrs: Record<string, unknown>) => (attrs.showContainer ? { "data-show-container": "true" } : {}),
    },
  })),
];
