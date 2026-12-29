const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

export function slugify(input: string): string {
  return plain(input)
    .replace(/[^\w\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120)
    .replace(/-+$/, "");
}

/**
 * A path as it is being typed: spaces become hyphens, a pasted link loses its
 * domain, and it always starts with "/". A hyphen at the end stays, because
 * more may follow it; readSegments drops it.
 */
export function tidyPath(input: string): string {
  const path = plain(input)
    .trimStart()
    .replace(/^https?:\/\/[^/]*/, "")
    .replace(/^[^/\s]*\.[^/\s]*(?=\/)/, "")
    .replace(/[?#].*$/, "")
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9/-]/g, "");
  return `/${path}`.replace(/-+/g, "-").replace(/\/-+/g, "/").replace(/\/+/g, "/");
}

/**
 * The first part of a web address as it is being typed: "My Recipes" is
 * "my-recipes", and a pasted "recipes.thinketh.is" is "recipes". A hyphen at
 * the end stays, because more may follow it. 63 is the longest DNS allows.
 */
export function tidyAddressName(input: string): string {
  return plain(input)
    .trimStart()
    .replace(/^https?:\/\//, "")
    .replace(/[./:?#].*$/, "")
    .replace(/[\s_]+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-/, "")
    .slice(0, 63);
}

/** The parts of a path: "/writing/essays" is ["writing", "essays"]. */
export function readSegments(path: string): string[] {
  return path
    .split("/")
    .map((part) => part.replace(/^-+|-+$/g, ""))
    .filter(Boolean);
}

/** A name for a section known only by its address: "soil-life" is "Soil life". */
export function titleFromSlug(slug: string): string {
  const words = slug.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const INVALID_SLUG_ERROR = "Use only a–z, 0–9 and single hyphens.";

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 120;
}
