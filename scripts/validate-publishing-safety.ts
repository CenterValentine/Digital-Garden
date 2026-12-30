/**
 * Published HTML must be safe whatever an author's fields contain, and
 * sanitizing must not change what honest content looks like.
 *
 *   1. Attack every attribute of every node and mark in the publishing schema.
 *   2. Every publishing fixture keeps its elements, text, links and styles.
 *   3. Image addresses can't break out of a CSS url().
 *   4. Nothing goes around the shared helpers, and the published-page policy
 *      covers exactly the published pages.
 *   5. Zod never asks to use eval, which that policy would report.
 *
 *   pnpm publishing:safety:check
 */

import { readdirSync, readFileSync } from "node:fs";
import { DOMSerializer, Node } from "@tiptap/pm/model";
import { getSchema, type JSONContent } from "@tiptap/core";
import { JSDOM } from "jsdom";
import { config as zodConfig } from "zod/v4/core";
import "@/instrumentation-client";
import { getServerExtensions } from "@/lib/domain/editor/extensions-server";
import { renderPublishedHtml } from "@/lib/domain/publishing/render-html";
import { sanitizePublishedHtml } from "@/lib/domain/content/published-html-sanitizer";
import { coverStyle, cssImageUrl } from "@/lib/domain/content/cover-image";
import { APP_ROUTES, isPublishedPage, publishedPolicy } from "@/lib/domain/platform/published-policy";

const { document } = new JSDOM("").window;
const failures: string[] = [];
const expect = (ok: boolean, message: string) => {
  if (!ok) failures.push(message);
};
const parse = (html: string) => {
  const root = document.createElement("div");
  root.innerHTML = html;
  return root;
};

// ── 1. Attacks ───────────────────────────────────────────────────────────────

const SCRIPT_URL = "javascript:alert(1)";
const listOf = (url: string) =>
  JSON.stringify([{ url, href: url, src: url, label: "x", name: "x", platform: "website", alt: "x", title: "x" }]);
const ATTACKS = [
  SCRIPT_URL,
  " \tJaVa\nScript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  listOf(SCRIPT_URL),
  "red;position:fixed;inset:0;z-index:9999",
  "red;pos\\69tion:fi\\78 ed",
  "red;position:var(--x);--x:fixed",
  "red;margin-top:-100vh;transform:scale(50)",
  '"><script>alert(1)</script><img src=x onerror=alert(1)>',
];
const URL_ATTRS = ["href", "src", "action", "formaction", "xlink:href", "poster", "srcdoc", "data"];
const MOVES_ELEMENT = /(^|;)\s*(position|inset|top|right|bottom|left|z-index|margin[\w-]*|transform)\s*:/i;

function dangers(html: string): string[] {
  const found: string[] = [];
  const root = parse(html);
  if (root.querySelector("script, object, embed, base, meta, link")) found.push("active element");
  for (const el of Array.from(root.querySelectorAll("*"))) {
    for (const { name, value } of Array.from(el.attributes)) {
      const scheme = value.replace(/[\u0000-\u0020]/g, "").toLowerCase();
      if (name.startsWith("on")) found.push(`${name} handler`);
      if (URL_ATTRS.includes(name) && /^(javascript|vbscript|data:text)/.test(scheme)) found.push(`${name}=${value}`);
      if (name === "style" && !el.closest('[data-block-type="videoEmbed"]') && MOVES_ELEMENT.test(value)) {
        found.push(`style=${value}`);
      }
    }
  }
  return found;
}

const schema = getSchema(getServerExtensions());
const LABEL = /text|label|title|name|headline/i;
let attacked = 0;
let rendered = 0;

for (const [name, type] of Object.entries(schema.nodes)) {
  const declared = Object.entries(type.spec.attrs ?? {});
  for (const [target] of declared) {
    for (const attack of ATTACKS) {
      const attrs: Record<string, unknown> = {};
      // Buttons only render with a label, so fill the labels in.
      for (const [key, spec] of declared) attrs[key] = LABEL.test(key) ? "x" : (spec.default ?? "x");
      attrs[target] = attack;
      attacked += 1;
      let html: string;
      try {
        const node = type.createAndFill(attrs);
        if (!node) continue;
        const json = node.toJSON() as JSONContent;
        const block = type.isInline ? { type: "paragraph", content: [json] } : json;
        html = renderPublishedHtml(name === "doc" ? json : { type: "doc", content: [block] }, new Map());
      } catch {
        continue; // refused before it could render
      }
      rendered += 1;
      for (const danger of dangers(html)) failures.push(`${name}.${target}: ${danger}`);
    }
  }
}
for (const [name, type] of Object.entries(schema.marks)) {
  for (const target of Object.keys(type.spec.attrs ?? {})) {
    for (const attack of ATTACKS) {
      const text = { type: "text", text: "x", marks: [{ type: name, attrs: { [target]: attack } }] };
      attacked += 1;
      try {
        const html = renderPublishedHtml({ type: "doc", content: [{ type: "paragraph", content: [text] }] }, new Map());
        rendered += 1;
        for (const danger of dangers(html)) failures.push(`mark ${name}.${target}: ${danger}`);
      } catch {
        continue;
      }
    }
  }
}
expect(rendered > 1000, `only ${rendered} of ${attacked} attacks rendered, so the sweep isn't testing much`);

// ── 2. Honest content is unchanged ───────────────────────────────────────────

const serializer = DOMSerializer.fromSchema(schema);
/** Everything a visitor or the page script can notice. Internal attributes (blockid, blocktype…) don't count. */
const VISIBLE = /^(data-|aria-|class$|id$|style$|href$|src$|action$|method$|target$|rel$|alt$|title$|type$|name$|value$|placeholder$|checked$|disabled$|required$|open$|role$|controls$|autoplay$|muted$|playsinline$|loading$|allow$|allowfullscreen$|frameborder$|width$|height$|colspan$|rowspan$|datetime$|start$|contenteditable$|min$|max$|step$|selected$|for$)/;
const outline = (root: Element) =>
  Array.from(root.querySelectorAll("*")).map(
    (el) =>
      `${el.tagName} ${Array.from(el.attributes)
        .filter((a) => VISIBLE.test(a.name))
        .map((a) => `${a.name}=${a.value}`)
        .sort()
        .join(" ")}`,
  );

const FIXTURES = "tests/e2e/_fixtures/publishing";
const fixtures = readdirSync(FIXTURES).filter((file) => file.endsWith(".json"));
const honest: Array<[string, JSONContent]> = fixtures.map((file) => [
  file,
  JSON.parse(readFileSync(`${FIXTURES}/${file}`, "utf8")) as JSONContent,
]);
const block = (type: string, attrs: Record<string, unknown>): JSONContent => ({ type: "doc", content: [{ type, attrs }] });
honest.push(
  ["video file", block("videoEmbed", { url: "https://example.com/a.mp4", autoplay: true })],
  ["video frame", block("videoEmbed", { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" })],
  ["block background", block("statBlock", { value: "1", label: "x", bgColor: "#123456" })],
  ["sized image", block("image", { src: "https://example.com/a.png", width: "50%" })],
  ["mail link", { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "x", marks: [{ type: "link", attrs: { href: "mailto:a@example.com" } }] }] }] }],
);
for (const [name, doc] of honest) {
  const raw = document.createElement("div");
  raw.appendChild(serializer.serializeFragment(Node.fromJSON(schema, doc).content, { document }));
  const before = outline(raw);
  const clean = parse(sanitizePublishedHtml(raw.innerHTML));
  const after = outline(clean);
  const changed = before.findIndex((line, i) => line !== after[i]);
  expect(changed === -1 && before.length === after.length, `${name} changed:\n      ${before[changed]}\n      ${after[changed]}`);
  expect(raw.textContent === clean.textContent, `${name}: text changed`);
}
const anchors = parse(sanitizePublishedHtml('<h2 id="links">Links</h2><h2 id="title">Title</h2>'));
expect(anchors.querySelectorAll("[id]").length === 2, "heading anchors named like document properties were removed");

// ── 3. Image addresses ───────────────────────────────────────────────────────

for (const bad of [null, "", SCRIPT_URL, "data:image/svg+xml,<svg/>", "//evil.example/a.png", "x);position:fixed"]) {
  expect(cssImageUrl(bad) === undefined, `cssImageUrl accepted ${bad}`);
}
expect(cssImageUrl("https://a.example/b (1).png") === 'url("https://a.example/b (1).png")', "cssImageUrl changed a plain address");
expect(cssImageUrl('/a.png");position:fixed;x:url("') === 'url("/a.png%22);position:fixed;x:url(%22")', "cssImageUrl let a quote through");

expect(coverStyle(SCRIPT_URL) === undefined, "coverStyle accepted a script address");

// ── 4. The shared path ───────────────────────────────────────────────────────

const read = (file: string) => readFileSync(file, "utf8");
const BLOCKS = "extensions/publishing/blocks";
for (const file of readdirSync(BLOCKS)) {
  expect(!/innerHTML = (?!["'])/.test(read(`${BLOCKS}/${file}`)), `${file}: use setPreviewHtml, not innerHTML`);
}
const RENDERERS = "components/public/renderers";
for (const file of readdirSync(RENDERERS)) {
  expect(!read(`${RENDERERS}/${file}`).includes("url(${"), `${file}: use coverStyle, not url()`);
}
expect(!read("components/public/PublicPageScript.tsx").includes("innerHTML"), "PublicPageScript: insert text, not HTML");

const folders = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => (entry.name.startsWith("(") ? folders(`${dir}/${entry.name}`) : [entry.name]));
for (const route of new Set(folders("app"))) {
  if (route === "u" || route.startsWith("[")) continue;
  expect(APP_ROUTES.has(route), `app/${route} is missing from APP_ROUTES, so it would get the published-page policy`);
}
for (const page of ["/", "/u/learn", "/u/learn/field-guide/soil", "/blog/post", "/preview/abc/blog"]) {
  expect(isPublishedPage(page), `${page} would get no policy`);
}
const scripts = publishedPolicy("abc").split("; ").find((part) => part.startsWith("script-src"));
expect(scripts === "script-src 'nonce-abc' 'strict-dynamic'", `script rule is too loose: ${scripts}`);
expect(zodConfig().jitless === true, "instrumentation-client.ts must set zod to jitless, or every page view files a report");

if (failures.length > 0) {
  const unique = Array.from(new Set(failures));
  console.error(`publishing safety: ${unique.length} problem(s)\n  ${unique.slice(0, 40).join("\n  ")}`);
  process.exit(1);
}
console.log(`publishing safety: OK — ${rendered} attacks came out harmless, ${honest.length} honest samples unchanged`);
process.exit(0);
