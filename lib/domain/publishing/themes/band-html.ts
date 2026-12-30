/**
 * Fills the parts of an author's own top band (PUBLISHED-THEMES-PLAN §3). The
 * server does it on every page, so an AI never copies section names into its
 * HTML and they can't go stale. Run only on already cleaned HTML.
 */
import { JSDOM } from "jsdom";
import { SAFE_LINK } from "./clean-html";

export interface BandValues {
  name: string;
  home: string;
  logo: string;
  /** A second file for dark mode, when the site has one. */
  logoDark?: string;
  links: { label: string; href: string }[];
  crumbs: { label: string; href?: string }[];
  /** This page's path, to mark the current section. */
  path: string;
  themeSwitch: boolean;
}

export function fillBand(html: string, values: BandValues): string {
  const { window } = new JSDOM(`<body>${html}</body>`);
  const document = window.document;
  const label = `${values.name}, home`;

  const element = (tag: string, attributes: Record<string, string>, text?: string) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const anchor = (href: string, attributes: Record<string, string> = {}, text?: string) =>
    element("a", { ...attributes, href }, text);

  /** The author's class, id and style stay with what replaces the part. */
  const carry = (from: Element, to: Element) => {
    for (const name of ["class", "id", "style"]) {
      const value = from.getAttribute(name);
      if (!value) continue;
      to.setAttribute(name, name === "class" && to.getAttribute("class") ? `${to.getAttribute("class")} ${value}` : value);
    }
  };
  const replace = (tag: string, build: (node: Element) => Element | null) => {
    for (const node of Array.from(document.querySelectorAll(tag))) {
      const next = build(node);
      if (next) {
        carry(node, next);
        node.replaceWith(next);
      } else node.remove();
    }
  };

  replace("site-home", (node) => {
    const own = node.getAttribute("href")?.trim();
    const link = anchor(own && SAFE_LINK.test(own) ? own : values.home, { class: "pub-site-home", title: label });
    link.append(...Array.from(node.childNodes));
    if (!link.textContent?.trim() && !link.querySelector("img,svg")) link.setAttribute("aria-label", label);
    return link;
  });
  const inLink = (node: Element) => !!node.parentElement?.closest("a");
  replace("site-logo", (node) => {
    const alt = inLink(node) ? "" : label;
    const image = element("img", { src: values.logo, alt, class: values.logoDark ? "pub-logo pub-only-light" : "pub-logo" });
    const wrap = element("span", { class: "pub-own-logo" });
    wrap.append(image);
    if (values.logoDark) wrap.append(element("img", { src: values.logoDark, alt, class: "pub-logo pub-only-dark" }));
    if (inLink(node)) return wrap;
    const link = anchor(values.home, { class: "pub-home", title: label });
    link.append(wrap);
    return link;
  });
  replace("site-name", (node) =>
    inLink(node)
      ? element("span", { class: "pub-home-name" }, values.name)
      : anchor(values.home, { class: "pub-home pub-home-name" }, values.name),
  );
  replace("site-links", () => {
    if (values.links.length === 0) return null;
    const wrap = element("div", { class: "pub-link-set" });
    const list = () => {
      const nav = element("nav", { class: "pub-links", "aria-label": "Sections" });
      for (const link of values.links) {
        const here = values.path === link.href;
        const inside = !here && values.path.startsWith(`${link.href}/`);
        nav.append(anchor(link.href, here || inside ? { "aria-current": here ? "page" : "location" } : {}, link.label));
      }
      return nav;
    };
    // Folds the links on a narrow screen, with no script needed.
    const menu = element("details", { class: "pub-menu" });
    menu.append(element("summary", {}, "Menu"), list());
    wrap.append(list(), menu);
    return wrap;
  });
  replace("site-breadcrumbs", () => {
    if (values.crumbs.length === 0) return null;
    const nav = element("nav", { class: "pub-crumbs pub-band-crumbs", "aria-label": "Breadcrumb" });
    const list = element("ol", {});
    for (const crumb of values.crumbs) {
      const item = element("li", {});
      item.append(crumb.href ? anchor(crumb.href, {}, crumb.label) : element("span", { "aria-current": "page" }, crumb.label));
      list.append(item);
    }
    nav.append(list);
    return nav;
  });
  replace("site-theme-switch", () => (values.themeSwitch ? element("span", { class: "pub-switch-slot" }) : null));

  return document.body.innerHTML;
}
