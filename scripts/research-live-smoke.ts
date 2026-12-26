/**
 * Live smoke against the real research APIs (network required; not a gate).
 *   npx tsx scripts/research-live-smoke.ts
 *
 * Exercises each adapter's search + resolve against the public endpoints with
 * one well-known open-access paper, then federation and the two-round
 * identifier resolve. Uses RESEARCH_CONTACT_EMAIL / OPENALEX_API_KEY /
 * SEMANTIC_SCHOLAR_API_KEY from the environment when set.
 */

import assert from "node:assert/strict";
import type { AdapterContext, AdapterFetchOptions } from "../lib/domain/research/adapter";
import { RESEARCH_ADAPTERS, researchAdapter } from "../lib/domain/research/adapters";
import { federatedSearch, resolveWork } from "../lib/domain/research/federate";
import { parseIdentifierQuery } from "../lib/domain/research/identifiers";
import { researchScope } from "../lib/domain/research/scopes";
import { researchSource } from "../lib/domain/research/sources";

// "Attention Is All You Need" — arXiv 1706.03762; and a CC-BY PLOS paper with a PMCID.
const ARXIV = "1706.03762";
const PLOS_DOI = "10.1371/journal.pmed.0020124"; // Ioannidis 2005, CC-BY, PMC1182327

let lastArxivCall = 0;

const ctx: AdapterContext = {
  async fetchJson<T>(url: string, options?: { headers?: Record<string, string>; timeoutMs?: number; attempt?: number }) {
    const attempt = options?.attempt ?? 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 20_000);
    try {
      const response = await fetch(url, {
        headers: { "User-Agent": "DigitalGardenReader/1.0 (+https://github.com/CenterValentine/Digital-Garden)", Accept: "application/json", ...options?.headers },
        signal: controller.signal,
      });
      if (response.status === 404) return null;
      if (response.status === 429 && attempt < 4) {
        // Anonymous pools are shared; back off and retry so the adapter is still exercised.
        const wait = Number(response.headers.get("retry-after")) * 1000 || 4_000 * attempt;
        console.log(`    (${new URL(url).hostname} 429 — retrying in ${wait / 1000}s)`);
        clearTimeout(timer);
        await new Promise((resolve) => setTimeout(resolve, wait));
        return ctx.fetchJson(url, { ...options, attempt: attempt + 1 } as AdapterFetchOptions) as Promise<T | null>;
      }
      if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
      return (await response.json()) as T;
    } finally {
      clearTimeout(timer);
    }
  },
  async fetchText(url: string, options?: { headers?: Record<string, string>; timeoutMs?: number }) {
    // The app's per-source cap spaces arXiv calls (1 per 3 s); this harness does it by hand.
    if (new URL(url).hostname === "export.arxiv.org") {
      const wait = lastArxivCall + 3_100 - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      lastArxivCall = Date.now();
    }
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(url, {
        headers: { "User-Agent": "DigitalGardenReader/1.0 (+https://github.com/CenterValentine/Digital-Garden)", ...options?.headers },
        signal: AbortSignal.timeout(options?.timeoutMs ?? 30_000),
      });
      if (response.status === 404) return null;
      if ((response.status === 429 || response.status === 503) && attempt < 4) {
        const wait = Number(response.headers.get("retry-after")) * 1000 || 5_000 * attempt;
        console.log(`    (${new URL(url).hostname} ${response.status} — retrying in ${wait / 1000}s)`);
        await new Promise((resolve) => setTimeout(resolve, wait));
        continue;
      }
      if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
      return response.text();
    }
  },
  credential(id) {
    if (id === "contact-email") return process.env.RESEARCH_CONTACT_EMAIL ?? null;
    const source = researchSource(id);
    return source?.appKeyEnv ? process.env[source.appKeyEnv] ?? null : null;
  },
};

let checks = 0;
async function check(name: string, fn: () => Promise<void>) {
  const started = Date.now();
  await fn();
  checks += 1;
  console.log(`  ✓ ${name} (${Date.now() - started} ms)`);
}

async function main() {
  console.log("research live smoke");
  console.log(`  contact email: ${ctx.credential("contact-email") ? "set" : "NOT set (Unpaywall will be skipped)"}`);

  const openalex = researchAdapter("openalex")!;
  const s2 = researchAdapter("semantic-scholar")!;
  const crossref = researchAdapter("crossref")!;
  const unpaywall = researchAdapter("unpaywall")!;

  await check("OpenAlex resolve by DOI → ids, abstract, OA copy", async () => {
    const c = await openalex.resolve!({ scheme: "doi", value: PLOS_DOI }, ctx);
    assert.ok(c, "no candidate");
    assert.match(c.title ?? "", /research findings are false/i);
    assert.equal(c.identifiers.doi?.[0], PLOS_DOI);
    assert.ok(c.identifiers.pmid?.[0], "pmid missing");
    // OpenAlex doesn't always carry the PMCID even when one exists; S2/Europe PMC fill it.
    if (!c.identifiers.pmcid?.[0]) console.log("    (OpenAlex served no PMCID for this record)");
    assert.ok((c.abstract ?? "").length > 100, "abstract not rebuilt");
    assert.ok(c.copies?.some((copy) => copy.storable), "no storable OA copy");
    assert.equal(c.year, 2005);
  });

  await check("OpenAlex search with filters", async () => {
    const page = await openalex.search!({ text: "statin muscle symptoms randomized", yearFrom: 2015, openAccess: true, sort: "cited" }, ctx);
    assert.ok(page.candidates.length >= 5, `only ${page.candidates.length}`);
    assert.ok(page.candidates.every((c) => (c.year ?? 0) >= 2015), "year filter ignored");
    assert.ok(page.next, "no cursor");
  });

  /** A source throttling this machine (after repeated runs) is reported, not failed. */
  const skipThrottled = (label: string, fn: () => Promise<void>) => async () => {
    try {
      await fn();
    } catch (error) {
      if (error instanceof Error && (/429|503/.test(error.message) || error.name === "TimeoutError")) {
        console.log(`    – skipped: ${label} is throttling this machine right now (${error.name === "TimeoutError" ? "timeout" : error.message})`);
        return;
      }
      throw error;
    }
  };

  const skipOn429 = (fn: () => Promise<void>) => async () => {
    try {
      await fn();
    } catch (error) {
      if (error instanceof Error && /429/.test(error.message)) {
        console.log("    – skipped: anonymous pool exhausted (set SEMANTIC_SCHOLAR_API_KEY to exercise it)");
        return;
      }
      throw error;
    }
  };

  await check("Semantic Scholar resolve by arXiv → DOI learned, TLDR present", skipOn429(async () => {
    const c = await s2.resolve!({ scheme: "arxiv", value: ARXIV }, ctx);
    assert.ok(c, "no candidate");
    assert.match(c.title ?? "", /attention is all you need/i);
    assert.ok(c.identifiers.s2?.[0], "s2 id missing");
    assert.ok(c.identifiers.arxiv?.[0] === ARXIV);
    assert.ok((c.citedByCount ?? 0) > 10_000, "citation count implausible");
    // TLDR is served for most popular papers; warn rather than fail if absent.
    if (!c.tldr) console.log("    (no TLDR served for this paper)");
  }));

  await check("Semantic Scholar search", skipOn429(async () => {
    const page = await s2.search!({ text: "transformer attention mechanism", yearFrom: 2017, yearTo: 2018 }, ctx);
    assert.ok(page.candidates.length >= 5, `only ${page.candidates.length}`);
    assert.ok(page.total !== null && page.total > 0);
  }));

  await check("Crossref resolve by DOI → licence, container, VOR copy", async () => {
    const c = await crossref.resolve!({ scheme: "doi", value: PLOS_DOI }, ctx);
    assert.ok(c, "no candidate");
    assert.equal(c.license, "cc-by");
    assert.match(c.venue ?? "", /PLoS Medicine/i);
    assert.equal(c.type, "article");
    assert.ok(c.authors?.some((a) => /ioannidis/i.test(a.name)));
  });

  await check("Crossref search (bibliographic)", async () => {
    const page = await crossref.search!({ text: "why most published research findings are false", sort: "relevance" }, ctx);
    assert.ok(page.candidates.some((c) => c.identifiers.doi?.[0] === PLOS_DOI), "target not in first page");
  });

  if (ctx.credential("contact-email")) {
    await check("Unpaywall resolve by DOI → OA copies", async () => {
      const c = await unpaywall.resolve!({ scheme: "doi", value: PLOS_DOI }, ctx);
      assert.ok(c, "no candidate");
      assert.ok((c.copies?.length ?? 0) >= 1, "no copies");
      assert.equal(c.license, "cc-by");
    });
  } else {
    console.log("  – Unpaywall skipped (set RESEARCH_CONTACT_EMAIL to exercise it)");
  }

  await check("federated search merges the same paper from several sources", async () => {
    // As the app searches: the scope's sources that are on by default.
    const scholarly = researchScope("scholarly")!.sources;
    const { works, reports } = await federatedSearch({
      query: { text: "why most published research findings are false" },
      adapters: RESEARCH_ADAPTERS.filter((adapter) => scholarly.includes(adapter.info.id) && adapter.info.defaultOn),
      ctx,
      timeoutMs: 20_000,
    });
    for (const r of reports) console.log(`    ${r.source}: ${r.status} ${r.count} in ${r.ms} ms${r.error ? ` — ${r.error}` : ""}`);
    const target = works.find((w) => w.identifiers.doi?.[0] === PLOS_DOI);
    assert.ok(target, "target paper not found");
    assert.ok(target.provenance.length >= 2, `only ${target.provenance.join(",")} described it`);
    assert.equal(works.indexOf(target), 0, "target should rank first");
  });

  await check("resolve: PMID → OpenAlex learns the DOI → Crossref answers in round two", async () => {
    const identifiers = parseIdentifierQuery("PMID 16060722");
    assert.ok(identifiers);
    const { work, reports } = await resolveWork({ identifiers, adapters: RESEARCH_ADAPTERS, ctx, timeoutMs: 20_000 });
    for (const r of reports) console.log(`    ${r.source}: ${r.status}${r.error ? ` — ${r.error}` : ""}`);
    assert.ok(work, "no work");
    assert.equal(work.identifiers.doi?.[0], PLOS_DOI, "DOI not learned from OpenAlex");
    assert.ok(work.provenance.includes("openalex"));
    assert.ok(work.provenance.includes("crossref"), "round two (Crossref by learned DOI) did not fire");
    assert.equal(work.key, `doi:${PLOS_DOI}`, "canonical key should be the DOI");
    console.log(`    → ${work.key} · ${work.provenance.join(", ")} · ${work.copies.length} copies`);
  });

  await check("resolve: arXiv id → arXiv answers itself; S2 joins when it isn't rate-limited", async () => {
    // A NeurIPS paper: there is no DOI to learn, so this asserts identity, not round two.
    const identifiers = parseIdentifierQuery(`arXiv:${ARXIV}`);
    assert.ok(identifiers);
    const { work, reports } = await resolveWork({ identifiers, adapters: RESEARCH_ADAPTERS, ctx, timeoutMs: 20_000 });
    for (const r of reports) console.log(`    ${r.source}: ${r.status}${r.error ? ` — ${r.error}` : ""}`);
    assert.ok(work, "no work");
    assert.match(work.title, /attention is all you need/i);
    assert.ok(work.provenance.includes("arxiv"), "the arXiv adapter didn't answer its own id");
    if (reports.find((r) => r.source === "semantic-scholar")?.status === "ok") {
      assert.ok(work.provenance.includes("semantic-scholar"), "S2 answered but didn't merge");
    }
    console.log(`    → ${work.key} · ${work.provenance.join(", ")}`);
  });

  // ── domain-pack sources ──
  const PMCID = "PMC1182327";
  await check("Europe PMC resolve by DOI → PMCID (the reflow key) + OA copy; preprint search", async () => {
    const epmc = researchAdapter("europepmc")!;
    const c = await epmc.resolve!({ scheme: "doi", value: PLOS_DOI }, ctx);
    assert.ok(c, "no candidate");
    assert.equal(c.identifiers.pmcid?.[0], PMCID);
    assert.ok(c.copies?.some((copy) => copy.storable), "no storable Europe PMC copy");
    const page = await epmc.search!({ text: "sars-cov-2 spike", types: ["preprint"] }, ctx);
    assert.ok(page.candidates.length >= 5 && page.candidates.every((x) => x.type === "preprint"), "preprint filter ignored");
    assert.ok(page.next, "no cursor");
  });

  await check("PubMed search (esearch + esummary) and resolve by PMID", async () => {
    const pubmed = researchAdapter("pubmed")!;
    const page = await pubmed.search!({ text: "statin rechallenge", yearFrom: 2015 }, ctx);
    assert.ok(page.candidates.length >= 5, `only ${page.candidates.length}`);
    assert.ok(page.candidates.every((x) => x.identifiers.pmid?.length));
    const c = await pubmed.resolve!({ scheme: "pmid", value: "16060722" }, ctx);
    assert.equal(c?.identifiers.doi?.[0], PLOS_DOI);
  });

  await check("ClinicalTrials.gov search + resolve → trial face", async () => {
    const trials = researchAdapter("clinicaltrials")!;
    const page = await trials.search!({ text: "statin myopathy" }, ctx);
    assert.ok(page.candidates.length >= 5 && page.total, `only ${page.candidates.length}`);
    const c = await trials.resolve!({ scheme: "nct", value: "NCT04368728" }, ctx);
    assert.ok(c?.face?.status && c.face.enrollment, "face missing");
    console.log(`    → ${c.title} · ${c.face.phase} · ${c.face.status}`);
  });

  await check("bioRxiv resolve → latest version + the journal DOI", async () => {
    const c = await researchAdapter("biorxiv")!.resolve!({ scheme: "doi", value: "10.1101/2020.03.22.002386" }, ctx);
    assert.ok(c, "no candidate");
    assert.equal(c.face?.publishedAs, "10.1038/s41586-020-2286-9");
  });

  await check("arXiv resolve by id + search (Atom)", skipThrottled("arXiv", async () => {
    const arxiv = researchAdapter("arxiv")!;
    const c = await arxiv.resolve!({ scheme: "arxiv", value: ARXIV }, ctx);
    assert.match(c?.title ?? "", /attention is all you need/i);
    const page = await arxiv.search!({ text: "neighborhood attention transformer", yearFrom: 2022 }, ctx);
    assert.ok(page.candidates.length >= 5 && (page.total ?? 0) > 5, `only ${page.candidates.length}`);
  }));

  await check("OpenReview search → native submissions only", async () => {
    const page = await researchAdapter("openreview")!.search!({ text: "diffusion models" }, ctx);
    assert.ok(page.candidates.length >= 1, "no native records on the first page");
    assert.ok(page.candidates.every((x) => x.identifiers.openreview?.length && x.landingUrl?.startsWith("https://openreview.net/forum")));
  });

  await check("Hugging Face Papers search → arXiv records", async () => {
    const page = await researchAdapter("hf-papers")!.search!({ text: "diffusion" }, ctx);
    assert.ok(page.candidates.length >= 5 && page.candidates.every((x) => x.identifiers.arxiv?.length));
  });

  await check("CORE search (keyless unless CORE_API_KEY)", async () => {
    try {
      const page = await researchAdapter("core")!.search!({ text: "statin myotoxicity", yearFrom: 2010 }, ctx);
      assert.ok(page.candidates.length >= 1, "no results");
      assert.ok(page.candidates.every((x) => x.identifiers.core?.length));
    } catch (error) {
      if (error instanceof Error && /429/.test(error.message)) return console.log("    – skipped: CORE's keyless pool is busy");
      throw error;
    }
  });

  await check("DOAJ search", async () => {
    const page = await researchAdapter("doaj")!.search!({ text: "statin liver" }, ctx);
    assert.ok(page.candidates.length >= 5 && page.candidates.some((x) => x.identifiers.doi?.length));
  });

  // ── Law (US) ──
  await check("CourtListener: a pasted citation resolves to the case; search by words", async () => {
    const cl = researchAdapter("courtlistener")!;
    const roe = await cl.resolve!({ scheme: "case", value: "410 us 113" }, ctx);
    assert.match(roe?.title ?? "", /roe v\. wade/i);
    const page = await cl.search!({ text: "qualified immunity excessive force", yearFrom: 2015 }, ctx);
    assert.ok(page.candidates.length >= 5 && page.next, `only ${page.candidates.length}`);
  });

  await check("eCFR: search sections; resolve 12 CFR 1026.19; reflow text", async () => {
    const ecfr = researchAdapter("ecfr")!;
    const page = await ecfr.search!({ text: "closing disclosure" }, ctx);
    assert.ok(page.candidates.length >= 5 && page.candidates.every((c) => c.identifiers.cfr?.length));
    const section = await ecfr.resolve!({ scheme: "cfr", value: "12 cfr 1026.19" }, ctx);
    assert.match(section?.title ?? "", /1026\.19/);
    const html = await ctx.fetchText("https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-12?part=1026&section=1026.19");
    const { ecfrToSections } = await import("../lib/domain/research/fulltext-convert");
    const text = ecfrToSections(html ?? "", "12 CFR § 1026.19");
    assert.ok(text.sections.length >= 3, `only ${text.sections.length} sections`);
    console.log(`    → ${text.title} · ${text.sections.length} sections`);
  });

  await check("Federal Register: search rules; resolve by document number", async () => {
    const fr = researchAdapter("federal-register")!;
    const page = await fr.search!({ text: "truth in lending", yearFrom: 2024 }, ctx);
    assert.ok(page.candidates.length >= 5);
    const doc = await fr.resolve!({ scheme: "fr", value: page.candidates[0].identifiers.fr![0] }, ctx);
    assert.equal(doc?.title, page.candidates[0].title);
  });

  if (process.env.SERPAPI_KEY) {
    await check("Google Scholar via SerpAPI (paid — runs only with SERPAPI_KEY)", async () => {
      const keyed: AdapterContext = { ...ctx, credential: (id) => (id === "google-scholar" ? process.env.SERPAPI_KEY ?? null : ctx.credential(id)) };
      const page = await researchAdapter("google-scholar")!.search!({ text: "why most published research findings are false" }, keyed);
      assert.ok(page.candidates.some((c) => c.identifiers.doi?.[0] === PLOS_DOI), "target paper not lifted to its DOI");
    });
  } else {
    console.log("  – Google Scholar skipped (paid; set SERPAPI_KEY to exercise it)");
  }

  console.log(`research live smoke passed (${checks} checks)`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
