/**
 * The access ladder's "through your library" rung (RESEARCH-READER-PLAN.md
 * §2.2.4, client-safe, pure): links that send the user through their
 * institution's link resolver (OpenURL 1.0) or proxy (EZproxy). Templates
 * only — the library's own sign-in happens in the browser; nothing about the
 * user's credentials ever reaches us.
 */

import type { Work } from "./types";

export interface InstitutionSettings {
  name?: string;
  openUrl?: string;
  ezproxy?: string;
}

/** An OpenURL 1.0 (Z39.88-2004) KEV query for the Work: what a link resolver needs to find the library's copy. */
export function openUrlQuery(work: Work): string {
  const params = new URLSearchParams({ url_ver: "Z39.88-2004", ctx_ver: "Z39.88-2004", rfr_id: "info:sid/digitalgarden:research" });
  const doi = work.identifiers.doi?.[0];
  const pmid = work.identifiers.pmid?.[0];
  const isbn = work.identifiers.isbn?.[0];
  if (doi) params.append("rft_id", `info:doi/${doi}`);
  if (pmid) params.append("rft_id", `info:pmid/${pmid}`);
  const book = work.type === "book" || work.type === "chapter";
  params.set("rft_val_fmt", book ? "info:ofi/fmt:kev:mtx:book" : "info:ofi/fmt:kev:mtx:journal");
  params.set("rft.genre", work.type === "chapter" ? "bookitem" : book ? "book" : work.type === "preprint" ? "preprint" : "article");
  params.set(book && work.type === "book" ? "rft.btitle" : "rft.atitle", work.title);
  if (work.venue) params.set(book ? "rft.btitle" : "rft.jtitle", work.venue);
  if (work.year) params.set("rft.date", String(work.year));
  const first = work.authors[0]?.name;
  if (first) {
    const parts = first.trim().split(/\s+/);
    params.set("rft.aulast", parts[parts.length - 1]);
    if (parts.length > 1) params.set("rft.aufirst", parts.slice(0, -1).join(" "));
  }
  const face = work.face as { volume?: string; issue?: string; pages?: string; issn?: string[] };
  if (face.volume) params.set("rft.volume", face.volume);
  if (face.issue) params.set("rft.issue", face.issue);
  if (face.pages) {
    const [start, end] = face.pages.split(/[-–]/);
    params.set("rft.spage", start.trim());
    if (end) params.set("rft.epage", end.trim());
  }
  if (face.issn?.[0]) params.set("rft.issn", face.issn[0]);
  if (isbn) params.set("rft.isbn", isbn);
  return params.toString();
}

/** A URL through an EZproxy prefix ("…/login?url=" takes the target raw, as EZproxy expects). */
export function proxiedUrl(prefix: string, target: string): string {
  return /[?&]url=$/.test(prefix) ? `${prefix}${target}` : `${prefix.replace(/\/$/, "")}/login?url=${target}`;
}

/** The library links to offer for a Work (empty when no institution is set, or nothing to link). */
export function libraryLinks(work: Work, institution: InstitutionSettings | null | undefined): Array<{ label: string; url: string }> {
  if (!institution) return [];
  // These become hrefs: only https addresses, whatever reached the settings.
  const safe = (value: string | undefined) => (value && /^https:\/\//i.test(value.trim()) ? value.trim() : "");
  institution = { ...institution, openUrl: safe(institution.openUrl), ezproxy: safe(institution.ezproxy) };
  const name = institution.name?.trim() || "your library";
  const links: Array<{ label: string; url: string }> = [];
  if (institution.openUrl) {
    const base = institution.openUrl.trim();
    links.push({ label: `Find it at ${name}`, url: `${base}${base.includes("?") ? "&" : "?"}${openUrlQuery(work)}` });
  }
  const landing = work.identifiers.doi?.[0] ? `https://doi.org/${work.identifiers.doi[0]}` : work.landingUrl;
  if (institution.ezproxy && landing) {
    links.push({ label: `Open through ${name}'s proxy`, url: proxiedUrl(institution.ezproxy.trim(), landing) });
  }
  return links;
}
