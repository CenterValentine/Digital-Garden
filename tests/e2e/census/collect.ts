/**
 * In-page color collector for the census.
 *
 * `collectTextColors` is passed to `page.evaluate`, so it must be fully
 * self-contained: no imports or module-scope references inside it.
 *
 * For every visible piece of text it records:
 *   - the text color, with element opacity folded into its alpha;
 *   - the effective background, found by walking up the DOM and compositing
 *     translucent layers until an opaque one;
 *   - font size and weight;
 *   - flags for anything that makes the measurement untrustworthy.
 *
 * It reads computed styles, not pixels, so the result is identical on macOS
 * and Linux (no anti-aliasing tolerance needed).
 *
 * Except where computed styles can't know the answer: text on a blurred
 * (glass) panel, a gradient or image, or a translucent overlay. Those carry a
 * `sample` (the tight text box + the raw text color) and the spec measures
 * the real pixels behind them (`sampleBackgrounds`, below).
 */

/** Flags whose background a screenshot can settle. */
export const PIXEL_RESOLVABLE = [
  "unmeasurable:backdrop",
  "unmeasurable:bg-image",
  "unmeasurable:translucent-overlay",
];

export interface PixelSample {
  /**
   * Viewport CSS pixels: x, y, width, height of the text itself. Null while
   * it is off screen; the spec scrolls it into view (`window.__census`).
   */
  rect: [number, number, number, number] | null;
  /** The text color with element opacity folded into alpha, not yet composited. */
  fg: [number, number, number, number];
}

export interface RawEntry {
  key: string;
  text: string;
  /** Composited text color over the effective background, as [r,g,b]. */
  fg: [number, number, number];
  /** Effective background, as [r,g,b]. */
  bg: [number, number, number];
  px: number;
  weight: number;
  flags: string[];
  sample?: PixelSample;
}

/** Left on `window` by the last collect, so the spec can reveal off-screen entries. */
export interface CensusPageHandle {
  /** Aligned with the returned entries. */
  els: Element[];
  placeholder: boolean[];
  textBox: (el: Element, isPlaceholder: boolean) => [number, number, number, number] | null;
}

export function collectTextColors(): RawEntry[] {
  type RGBA = [number, number, number, number];

  // ── Color parsing: computed styles may be rgb(), oklch(), color(srgb …),
  // lab()… A 1×1 canvas converts any of them to 8-bit sRGB.
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const cache = new Map<string, RGBA>();
  const parse = (css: string): RGBA => {
    const hit = cache.get(css);
    if (hit) return hit;
    let out: RGBA = [0, 0, 0, 0];
    if (css && css !== "transparent") {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "#000";
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const d = ctx.getImageData(0, 0, 1, 1).data;
      out = [d[0], d[1], d[2], d[3] / 255];
    }
    cache.set(css, out);
    return out;
  };
  const over = (top: RGBA, under: [number, number, number]): [number, number, number] => [
    Math.round(top[0] * top[3] + under[0] * (1 - top[3])),
    Math.round(top[1] * top[3] + under[1] * (1 - top[3])),
    Math.round(top[2] * top[3] + under[2] * (1 - top[3])),
  ];

  // The browser canvas behind <html> follows `color-scheme`.
  const rootScheme = getComputedStyle(document.documentElement).colorScheme || "";
  const canvasColor: [number, number, number] = rootScheme.includes("dark") && !rootScheme.includes("light")
    ? [18, 18, 18]
    : [255, 255, 255];

  // ── Stable keys: built from landmarks, roles and labels, never classes
  // (classes are exactly what migrations change). Digits, ids and the month in
  // a date are normalized so timestamps and UUIDs don't churn the key.
  // A month beside a number is a date ("Dec #", "# January"); left in, it made
  // the baseline stale every time the month changed. Alone it is just a word
  // ("May Scribe make changes"), so it stays.
  const MONTH = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";
  const DATE_MONTH = new RegExp(`\\b${MONTH}\\b(?=\\.?,? #)|(?<=# )${MONTH}\\b`, "g");
  const norm = (s: string) =>
    s
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
      .replace(/\d+/g, "#")
      .replace(/\s+/g, " ")
      .replace(DATE_MONTH, "<month>")
      .trim();
  const LANDMARK_TAGS = new Set(["nav", "aside", "main", "header", "footer", "dialog", "form", "table", "ul", "ol"]);
  const describe = (el: Element): string | null => {
    const testId = el.getAttribute("data-testid");
    if (testId) return `[${norm(testId)}]`;
    const role = el.getAttribute("role");
    const label = el.getAttribute("aria-label");
    const tag = el.tagName.toLowerCase();
    if (role && label) return `${role}"${norm(label).slice(0, 32)}"`;
    if (role) return role;
    if (label) return `${tag}"${norm(label).slice(0, 32)}"`;
    if (LANDMARK_TAGS.has(tag)) return tag;
    if (el.hasAttribute("data-radix-popper-content-wrapper")) return "popper";
    if (el.classList.contains("ProseMirror")) return "prosemirror";
    return null;
  };
  const keyPath = (el: Element): string => {
    const parts: string[] = [];
    for (let a: Element | null = el.parentElement; a && a !== document.body && parts.length < 4; a = a.parentElement) {
      const d = describe(a);
      if (d) parts.unshift(d);
    }
    return `${parts.join(">")}>${el.tagName.toLowerCase()}`;
  };

  // ── Background: walk up, collecting layers until one is opaque.
  const bgCache = new Map<Element, { rgb: [number, number, number]; flags: string[] }>();
  const effectiveBackground = (start: Element) => {
    const layers: RGBA[] = [];
    const flags = new Set<string>();
    let base: [number, number, number] | null = null;
    for (let el: Element | null = start; el; el = el.parentElement) {
      const cached = bgCache.get(el);
      if (cached) {
        base = cached.rgb;
        cached.flags.forEach((f) => flags.add(f));
        break;
      }
      const cs = getComputedStyle(el);
      if (cs.backgroundImage && cs.backgroundImage !== "none") flags.add("unmeasurable:bg-image");
      if (cs.mixBlendMode && cs.mixBlendMode !== "normal") flags.add("unmeasurable:blend");
      if (cs.filter && cs.filter !== "none") flags.add("unmeasurable:filter");
      const c = parse(cs.backgroundColor);
      if (c[3] >= 0.999) {
        base = [c[0], c[1], c[2]];
        break;
      }
      if (c[3] > 0) {
        layers.push(c);
        // A translucent layer on a positioned or blurred box paints over
        // whatever is behind it on screen, not necessarily its DOM parent.
        const positioned = cs.position === "fixed" || cs.position === "absolute" || cs.position === "sticky";
        const blurred = !!cs.backdropFilter && cs.backdropFilter !== "none";
        if (blurred) flags.add("unmeasurable:backdrop");
        else if (positioned) flags.add("unmeasurable:translucent-overlay");
      }
    }
    if (!base) {
      base = canvasColor;
      flags.add("canvas");
    }
    let rgb = base;
    for (let i = layers.length - 1; i >= 0; i--) rgb = over(layers[i], rgb);
    const result = { rgb, flags: [...flags] };
    if (layers.length === 0) bgCache.set(start, result);
    return result;
  };

  const opacityOf = (el: Element) => {
    let o = 1;
    for (let a: Element | null = el; a; a = a.parentElement) o *= parseFloat(getComputedStyle(a).opacity || "1");
    return o;
  };

  const isDisabled = (el: Element) =>
    !!el.closest(":disabled, [aria-disabled='true'], [data-disabled]");

  // ── Gather elements that own visible text.
  const owners = new Set<Element>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent || !n.textContent.trim()) continue;
    const el = n.parentElement;
    if (!el || owners.has(el)) continue;
    const tag = el.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE") continue;
    // Dev-only chrome (branch banner, PR checklist) differs per machine and branch.
    if (el.closest("[data-dev-chrome]")) continue;
    owners.add(el);
  }

  // The box the glyphs occupy (not the element's padding box), clipped to the
  // viewport; null when nothing of it is on screen or something covers it.
  const resolvable = new Set([
    "unmeasurable:backdrop",
    "unmeasurable:bg-image",
    "unmeasurable:translucent-overlay",
  ]);
  const textBox = (el: Element, isPlaceholder: boolean): [number, number, number, number] | null => {
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    if (isPlaceholder) {
      const box = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      l = box.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
      r = box.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
      const contentTop = box.top + parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop);
      const contentBottom = box.bottom - parseFloat(cs.borderBottomWidth) - parseFloat(cs.paddingBottom);
      const lineHeight = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2; // "normal" → NaN
      if (el instanceof HTMLInputElement && contentBottom - contentTop > lineHeight) {
        // A single-line input centers its text in the content box. Starting the box
        // at the top of the content area put the border's row inside it whenever
        // the input sat at a fractional pixel offset (h-8 + no vertical padding),
        // and the worst-pixel sampler then took the border for the ground.
        t = contentTop + (contentBottom - contentTop - lineHeight) / 2;
        b = t + lineHeight;
      } else {
        t = contentTop;
        b = Math.min(contentBottom, t + lineHeight);
      }
    } else {
      const range = document.createRange();
      for (const n of el.childNodes) {
        if (n.nodeType !== Node.TEXT_NODE || !n.textContent?.trim()) continue;
        range.selectNodeContents(n);
        const box = range.getBoundingClientRect();
        if (box.width <= 0 || box.height <= 0) continue;
        l = Math.min(l, box.left); t = Math.min(t, box.top);
        r = Math.max(r, box.right); b = Math.max(b, box.bottom);
      }
    }
    l = Math.max(0, l); t = Math.max(0, t); r = Math.min(vw, r); b = Math.min(vh, b);
    if (!(r - l >= 1 && b - t >= 1)) return null;
    const hit = document.elementFromPoint((l + r) / 2, (t + b) / 2);
    if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) return null;
    return [l, t, r - l, b - t];
  };

  const entries: RawEntry[] = [];
  const handle: CensusPageHandle = { els: [], placeholder: [], textBox };
  const push = (el: Element, textValue: string, colorCss: string, extraFlags: string[]) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1 || rect.height <= 1) return; // sr-only and collapsed
    if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
    const opacity = opacityOf(el);
    if (opacity < 0.05) return;
    const cs = getComputedStyle(el);
    const flags = new Set(extraFlags);
    const fill = cs.getPropertyValue("-webkit-text-fill-color");
    if (cs.backgroundClip === "text" || (fill && parse(fill)[3] === 0 && parse(colorCss)[3] > 0)) {
      flags.add("unmeasurable:text-fill");
    }
    const bg = effectiveBackground(el);
    bg.flags.forEach((f) => flags.add(f));
    const c = parse(colorCss);
    const fg = over([c[0], c[1], c[2], c[3] * opacity], bg.rgb);
    if (opacity < 0.999) flags.add("opacity");
    if (isDisabled(el)) flags.add("disabled");
    const snippet = norm(textValue).slice(0, 48);
    const base = `${keyPath(el)}::${snippet}`;
    // Pixels can settle it only if every reason it's unmeasurable is one a
    // screenshot answers (a blend mode or text-fill trick is not).
    const unmeasurable = [...flags].filter((f) => f.startsWith("unmeasurable:"));
    const eligible = unmeasurable.length > 0 && unmeasurable.every((f) => resolvable.has(f));
    const box = eligible ? textBox(el, extraFlags.includes("placeholder")) : null;
    handle.els.push(el);
    handle.placeholder.push(extraFlags.includes("placeholder"));
    entries.push({
      // Repeats share one key on purpose: a numbered suffix follows DOM order,
      // which changes when panes mount in a different order. The spec keeps the
      // worst instance per key instead (worseEntry).
      key: base,
      text: textValue.replace(/\s+/g, " ").trim().slice(0, 60),
      fg,
      bg: bg.rgb,
      px: Math.round(parseFloat(cs.fontSize) * 10) / 10,
      weight: parseInt(cs.fontWeight, 10) || 400,
      flags: [...flags].sort(),
      ...(eligible ? { sample: { rect: box, fg: [c[0], c[1], c[2], c[3] * opacity] as [number, number, number, number] } } : {}),
    });
  };

  for (const el of owners) {
    const own = [...el.childNodes]
      .filter((c) => c.nodeType === Node.TEXT_NODE)
      .map((c) => c.textContent ?? "")
      .join(" ");
    if (!own.trim()) continue;
    push(el, own, getComputedStyle(el).color, []);
  }

  // Placeholders are text too, and a classic "too faint" offender.
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    "input[placeholder], textarea[placeholder]",
  )) {
    if (el.value || !el.placeholder.trim()) continue;
    push(el, el.placeholder, getComputedStyle(el, "::placeholder").color, ["placeholder"]);
  }

  (window as unknown as { __census?: CensusPageHandle }).__census = handle;
  return entries;
}
