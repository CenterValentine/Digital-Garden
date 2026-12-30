/**
 * Stand-in entries for a preview of a site with little published, so a design
 * is still judged with a full directory and a full article
 * (PUBLISHED-THEMES-PLAN §8). Only preview pages use these.
 */
import type { PublicItemWithPayloads } from "@/components/public/renderers/PublicItemRenderer";
import type { ArticleRow, SectionRow } from "../site-listing";

/** No slug can start with "~", so these addresses can't hide a real page. */
export const SAMPLE_SEGMENT = "~sample";
/** No section or article has this id, so queries about a sample find nothing. */
export const SAMPLE_ID = "00000000-0000-4000-8000-000000000000";

const DATE = new Date("2026-01-12T12:00:00Z");

export function sampleRows(basePath: string): ArticleRow[] {
  const row = (n: number, title: string, intro: string | null, tags: string[], minutes: number): ArticleRow => ({
    id: `sample-${n}`,
    href: `${basePath}/${SAMPLE_SEGMENT}/article`,
    title,
    intro,
    date: new Date(DATE.getTime() - n * 9 * 86_400_000),
    section: "Sample",
    minutes,
    tags,
  });
  return [
    { ...row(1, "A sample entry with a cover", "A sentence or two that introduces the article.", ["notes"], 4), cover: { background: "linear-gradient(135deg,#8a9a7b,#c7b58a)" } },
    row(2, "A much longer sample title, to show how a heading wraps onto a second line", "Short introduction.", [], 11),
    row(3, "An entry without an introduction", null, [], 2),
  ];
}

export function sampleSection(basePath: string): SectionRow {
  return {
    id: "sample-section",
    href: `${basePath}/${SAMPLE_SEGMENT}`,
    title: "A sample section",
    about: "What this part of the site collects.",
    articles: 3,
    sections: 0,
  };
}

const text = (value: string, marks?: { type: string; attrs?: Record<string, unknown> }[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const paragraph = (...content: object[]) => ({ type: "paragraph", content });
const heading = (level: number, value: string) => ({ type: "heading", attrs: { level }, content: [text(value)] });
const cell = (type: "tableHeader" | "tableCell", value: string) => ({ type, content: [paragraph(text(value))] });

/** One of everything a theme styles. */
const SAMPLE_BODY = {
  type: "doc",
  content: [
    paragraph(
      text("This sample shows how the theme treats an article. It has "),
      text("bold text", [{ type: "bold" }]),
      text(", "),
      text("a link", [{ type: "link", attrs: { href: "#sample" } }]),
      text(" and enough words to judge how comfortably a paragraph reads from one line to the next."),
    ),
    heading(2, "A heading"),
    paragraph(text("A second paragraph follows the heading, so the space above and below it can be seen together.")),
    { type: "blockquote", content: [paragraph(text("A quotation, set apart from the text around it."))] },
    heading(3, "A smaller heading"),
    {
      type: "bulletList",
      content: ["The first point", "The second point"].map((v) => ({ type: "listItem", content: [paragraph(text(v))] })),
    },
    { type: "horizontalRule" },
    {
      type: "table",
      content: [
        { type: "tableRow", content: [cell("tableHeader", "Part"), cell("tableHeader", "What it shows")] },
        { type: "tableRow", content: [cell("tableCell", "Table"), cell("tableCell", "Lines and header color")] },
      ],
    },
    { type: "codeBlock", content: [text("const theme = \"sample\";")] },
  ],
};

export function sampleItem(tenantId: string, ownerId: string): PublicItemWithPayloads {
  return {
    id: SAMPLE_ID,
    tenantId,
    ownerId,
    pathId: SAMPLE_ID,
    slug: "sample",
    publicTitle: "A sample article",
    publicTags: ["sample"],
    payloadType: "blog_post",
    firstPublishedAt: DATE,
    path: { id: SAMPLE_ID, slug: "sample", title: "Sample" },
    publishedRevision: { bodyJson: SAMPLE_BODY, readingTimeMinutes: 3 },
    blogPostPayload: { excerpt: "An introduction of a sentence or two, above the article itself.", coverImageUrl: null, coverPosition: null },
  } as unknown as PublicItemWithPayloads;
}
