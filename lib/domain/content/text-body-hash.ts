/**
 * The body hash of a TEXT payload (code and HTML items): SHA-256 of the UTF-8
 * text, hex. The note editor's equivalent is `hashTiptap`; this is the same
 * optimistic-concurrency contract for the code viewer — the client echoes the
 * hash it loaded in `X-Body-Hash`, and the PATCH route refuses a save whose
 * hash no longer matches (409 PRECONDITION_FAILED) instead of overwriting an
 * edit the viewer never saw (an AI's garden_demo_edit, another tab).
 *
 * Web Crypto, so the browser and the server compute it with one function.
 */
export async function textBodyHash(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
