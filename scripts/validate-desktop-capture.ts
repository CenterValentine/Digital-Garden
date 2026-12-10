/**
 * Quick-capture gate (lib/domain/desktop/capture.ts).
 *
 * 1. LOCAL TIME. The periodic-notes resolver decides "today" from the client's
 *    `localDateTime` (YYYY-MM-DDTHH:mm:ss, no zone). An ISO/UTC string would file a
 *    late-evening capture under tomorrow for anyone west of UTC.
 * 2. BLANK. Whitespace-only text is never appended (it would add an empty
 *    paragraph to the daily note on every stray Esc/⌘↩).
 * 3. SHAPE. buildCaptureDoc always returns { type: "doc", content: [...] }: the
 *    append route refuses anything without a content array.
 *
 * Run: pnpm desktop:capture:check
 */
import type { JSONContent } from "@tiptap/core";
import {
  TODAY_TARGET,
  buildCaptureDoc,
  captureImageNode,
  captureTimeLabel,
  isBlankCapture,
  localDateTime,
  parseStoredTarget,
  suggestNoteTitle,
} from "@/lib/domain/desktop/capture";

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}

// 1. Local time, zero-padded, no zone. new Date(y, m, d, …) is local time.
const evening = new Date(2026, 11, 5, 23, 7, 9);
check(localDateTime(evening) === "2026-12-05T23:07:09", "local, zero-padded, no zone");
check(!/[Z+]/.test(localDateTime(evening)), "no UTC marker or offset");
check(localDateTime(new Date(2026, 0, 1, 0, 0, 0)) === "2026-01-01T00:00:00", "midnight on Jan 1");
check(captureTimeLabel(new Date(2026, 0, 1, 7, 5)) === "07:05", "HH:mm label is zero-padded");

// 2. Blank.
check(isBlankCapture("") && isBlankCapture("  \n\t "), "empty and whitespace-only are blank");
check(!isBlankCapture(" x "), "any visible character is content");

// 3. Shape, whatever the converter returns.
const paragraphs = (md: string): JSONContent => ({
  type: "doc",
  content: md.split("\n").map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })),
});
const doc = buildCaptureDoc("  first\nsecond  ", evening, paragraphs);
check(doc.type === "doc" && Array.isArray(doc.content), "returns a doc with a content array");
check(doc.content?.length === 2, "converter output is kept (one block per line here)");
check(
  JSON.stringify(doc).includes('"first"') && !JSON.stringify(doc).includes('"  first"'),
  "text is trimmed before conversion",
);
const empty = buildCaptureDoc("x", evening, () => ({ type: "doc" }));
check(Array.isArray(empty.content) && empty.content.length === 0, "a converter with no content still yields an array");

// 4. Screen clips: appended AFTER the text, as the editor's own image node.
const clip = { contentId: "11111111-2222-4333-8444-555555555555", downloadUrl: "/api/content/content/x/download?stream=true" };
const withClip = buildCaptureDoc("note", evening, paragraphs, [clip]);
check(withClip.content?.length === 2 && withClip.content[1]?.type === "image", "a clip is appended after the text");
const node = captureImageNode(clip);
check(
  node.attrs?.contentId === clip.contentId && node.attrs?.src === clip.downloadUrl && node.attrs?.source === "user-uploaded",
  "image node carries src (download proxy), contentId (referenced upload) and source like a pasted image",
);
const clipOnly = buildCaptureDoc("   ", evening, () => {
  throw new Error("converter must not run for blank text");
}, [clip]);
check(clipOnly.content?.length === 1 && clipOnly.content[0]?.type === "image", "clip-only capture: no text blocks, converter not called");

// 5. Remembered target: untrusted storage falls back to Today, never throws.
check(parseStoredTarget(null).kind === "today", "nothing stored → Today");
check(parseStoredTarget("not json").kind === "today", "garbage → Today");
check(parseStoredTarget('{"kind":"note"}').kind === "today", "a note with no id → Today");
const remembered = parseStoredTarget('{"kind":"note","id":"abc","title":"Ideas"}');
check(remembered.kind === "note" && remembered.id === "abc" && remembered.title === "Ideas", "a stored note round-trips");
check(parseStoredTarget(JSON.stringify(TODAY_TARGET)).kind === "today", "a stored Today round-trips");

// 6. "+ New Note" title from the capture (Move to Note rule).
check(suggestNoteTitle("\n\n## Weekly plan\nmore") === "Weekly plan", "first non-empty line, heading marker stripped");
check(suggestNoteTitle("- **buy** milk") === "buy milk", "list marker and emphasis stripped");
check(suggestNoteTitle("   ") === "Quick capture", "blank → default title");
check(suggestNoteTitle("x".repeat(200)).length === 80, "bounded");

if (failures > 0) {
  console.error(`\ndesktop:capture:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("desktop:capture:check — local time, blank handling and doc shape hold");
