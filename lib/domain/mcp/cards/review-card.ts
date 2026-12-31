/**
 * The review card: a flashcard session a chat host draws inline. Flip, rate,
 * next, with each rating recorded through `garden_grade_flashcard`.
 *
 * Pure: no server imports, so the gates can load it.
 *
 * It keeps the note card's rules (cards/note-card.ts): no `innerHTML`, no
 * network, no external URLs, every host message checked against
 * `window.parent`, an empty CSP, and card data only in `_meta`, so the model
 * never reads an answer it didn't ask for.
 *
 * The bridge is a second copy of the note card's, on purpose: that card just
 * shipped a handshake fix and is awaiting its smoke, so it is left untouched.
 * `mcp:flashcards:check` holds this copy to the same handshake. Fold the two
 * into one module once the note card is verified in production.
 */

import type { FlashcardShownSide } from "@/lib/domain/flashcards/types";

/** Versioned so a changed card is a new URI, never a silently different old one. */
export const REVIEW_CARD_URI = "ui://garden/review-card.v1.html";

/** Where the session's cards, with answers, live in a tool result's `_meta`. */
export const REVIEW_META_KEY = "garden/review";

/** `_meta` on the review tool: where its View lives. */
export const REVIEW_CARD_TOOL_META = { ui: { resourceUri: REVIEW_CARD_URI } } as const;

/** One card as the View draws it. */
export interface ReviewCardFace {
  id: string;
  stamp: string;
  shownSide: FlashcardShownSide;
  promptLabel: string;
  prompt: string;
  answerLabel: string;
  answer: string;
}

/**
 * The View. One file, no build step. Embedded JS uses no backticks and no
 * template placeholders, so it survives being a template string.
 */
export const REVIEW_CARD_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Flashcard review</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: transparent; }
  body {
    font-family: var(--font-sans, system-ui, -apple-system, "Segoe UI", sans-serif);
    font-size: 14px; line-height: 1.45;
    color: var(--color-text-primary, light-dark(#1f1f1f, #ececec));
  }
  #card { display: block; padding: 14px; }
  [hidden] { display: none !important; }
  .meta, .label, .note { margin: 0; font-size: 12px; color: var(--color-text-secondary, light-dark(#5c5c5c, #b0b0b0)); }
  .label { margin-top: 10px; font-weight: 600; }
  .side { margin: 4px 0 0; font-size: 17px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 320px; overflow: auto; }
  /* Focus moves to the answer for screen readers; it isn't a control, so no box. */
  #answer:focus { outline: none; }
  #answerBox { margin-top: 10px; border-top: 1px solid var(--color-border-primary, light-dark(#c9c9c6, #4a4a4a)); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .btn {
    padding: 8px 14px; font-family: inherit; font-weight: 600; font-size: 13px; cursor: pointer; color: inherit;
    border-radius: var(--border-radius-md, 8px);
    border: 1px solid var(--color-border-primary, light-dark(#c9c9c6, #4a4a4a));
    background: var(--color-background-primary, light-dark(#ffffff, #1f1f1f));
  }
  .btn:hover { background: var(--color-background-secondary, light-dark(#f0f0ee, #2b2b2b)); }
  .btn:focus-visible { outline: 2px solid var(--color-ring-primary, light-dark(#1a56db, #7aa7ff)); outline-offset: 2px; }
  .btn[disabled] { opacity: 0.5; cursor: default; }
  .quiet { margin-left: auto; font-weight: 400; }
  kbd { margin-left: 6px; font: inherit; font-weight: 400; opacity: 0.6; }
  .note { margin-top: 10px; }
</style>
</head>
<body>
<main id="card" hidden role="group" aria-label="Flashcard review">
  <p class="meta" id="progress"></p>
  <section id="study">
    <p class="label" id="promptLabel"></p>
    <p class="side" id="prompt"></p>
    <div id="answerBox" hidden>
      <p class="label" id="answerLabel"></p>
      <p class="side" id="answer" tabindex="-1"></p>
    </div>
    <div class="actions">
      <button class="btn" id="flip" type="button">Show answer<kbd>space</kbd></button>
      <button class="btn rate" data-rating="again" type="button" hidden>Again<kbd>1</kbd></button>
      <button class="btn rate" data-rating="hard" type="button" hidden>Hard<kbd>2</kbd></button>
      <button class="btn rate" data-rating="good" type="button" hidden>Good<kbd>3</kbd></button>
      <button class="btn rate" data-rating="easy" type="button" hidden>Easy<kbd>4</kbd></button>
      <button class="btn quiet" id="skip" type="button">Skip</button>
    </div>
  </section>
  <p class="note" id="note" role="status" aria-live="polite"></p>
</main>
<script>
(function () {
  "use strict";
  var PROTOCOL = "2026-01-26";
  var REVIEW_KEY = "garden/review";
  var KEYS = { "1": "again", "2": "hard", "3": "good", "4": "easy" };
  var nextId = 1;
  var pending = {};
  var hostCaps = {};
  var cards = [];
  var index = 0;
  var appOnly = 0;
  var revealed = false;
  var busy = false;
  var shownAt = 0;
  var tally = { reviewed: 0, skipped: 0, again: 0, hard: 0, good: 0, easy: 0, missed: [] };

  function post(message) { window.parent.postMessage(message, "*"); }
  function request(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      post({ jsonrpc: "2.0", id: id, method: method, params: params || {} });
    });
  }
  function notify(method, params) { post({ jsonrpc: "2.0", method: method, params: params || {} }); }

  function el(id) { return document.getElementById(id); }
  function rateButtons() { return document.querySelectorAll(".rate"); }
  function setNote(text) { el("note").textContent = text || ""; }

  function setBusy(value) {
    busy = value;
    var buttons = document.querySelectorAll(".btn");
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = value;
  }

  function waitingLine() {
    if (!appOnly) return "";
    return appOnly + (appOnly === 1 ? " picture or sound card is" : " picture or sound cards are") + " waiting in the app.";
  }

  function breakdown() {
    return "again " + tally.again + ", hard " + tally.hard + ", good " + tally.good + ", easy " + tally.easy;
  }

  function finish() {
    el("study").hidden = true;
    el("progress").textContent = "Session done";
    var parts = [tally.reviewed + " reviewed (" + breakdown() + ")."];
    if (tally.skipped) parts.push(tally.skipped + " skipped.");
    if (waitingLine()) parts.push(waitingLine());
    setNote(parts.join(" "));
  }

  function show() {
    var card = cards[index];
    revealed = false;
    if (!card) { finish(); return; }
    el("study").hidden = false;
    el("progress").textContent = "Card " + (index + 1) + " of " + cards.length;
    el("promptLabel").textContent = card.promptLabel;
    el("prompt").textContent = card.prompt;
    el("answerLabel").textContent = card.answerLabel;
    el("answer").textContent = card.answer;
    el("answerBox").hidden = true;
    el("flip").hidden = false;
    var buttons = rateButtons();
    for (var i = 0; i < buttons.length; i++) buttons[i].hidden = true;
    shownAt = Date.now();
  }

  function flip() {
    if (busy || revealed || !cards[index]) return;
    revealed = true;
    el("answerBox").hidden = false;
    el("flip").hidden = true;
    var canRate = !!hostCaps.serverTools;
    var buttons = rateButtons();
    for (var i = 0; i < buttons.length; i++) buttons[i].hidden = !canRate;
    if (!canRate) setNote("This app can't record ratings from the card. Tell the assistant your rating in the chat.");
    el("answer").focus();
  }

  // What the assistant learns from the session: counts, and the prompts that
  // were hard. Never an answer.
  function tellTheModel() {
    if (!hostCaps.updateModelContext || !tally.reviewed) return;
    var text = "Flashcard review in the card: " + tally.reviewed + " of " + cards.length + " reviewed (" + breakdown() + "). These ratings are recorded; do not grade those cards again.";
    if (tally.missed.length) text += " Rated again or hard: " + tally.missed.join("; ");
    request("ui/update-model-context", { content: [{ type: "text", text: text }] }).then(null, function () { /* optional */ });
  }

  function advance(message) {
    index += 1;
    show();
    if (message && cards[index]) setNote(message);
  }

  function rate(rating) {
    var card = cards[index];
    if (busy || !revealed || !card || !hostCaps.serverTools) return;
    setBusy(true);
    setNote("Saving\u2026");
    var args = { cardId: card.id, stamp: card.stamp, rating: rating, userSaid: rating, responseTimeMs: Math.max(0, Date.now() - shownAt) };
    request("tools/call", { name: "garden_grade_flashcard", arguments: args }).then(function (res) {
      var sc = res && res.structuredContent && typeof res.structuredContent === "object" ? res.structuredContent : {};
      setBusy(false);
      if (sc.recorded === true) {
        tally.reviewed += 1;
        tally[rating] += 1;
        if ((rating === "again" || rating === "hard") && tally.missed.length < 5) tally.missed.push(card.prompt.slice(0, 80));
        tellTheModel();
        advance("Back " + (typeof sc.dueIn === "string" ? sc.dueIn : "later") + ".");
      } else if (sc.reason === "already-graded") {
        advance("That one was already reviewed.");
      } else if (sc.reason === "unavailable") {
        advance("That card is no longer available.");
      } else {
        setNote("That rating was not saved. Press it again to retry.");
      }
    }, function () {
      // A lost reply is safe to retry: the stamp records a rating only once.
      setBusy(false);
      setNote("Could not reach the garden. Press the rating again to retry.");
    });
  }

  el("flip").addEventListener("click", flip);
  el("skip").addEventListener("click", function () {
    if (busy || !cards[index]) return;
    tally.skipped += 1;
    setNote("");
    advance("");
  });
  Array.prototype.forEach.call(rateButtons(), function (button) {
    button.addEventListener("click", function () { rate(button.getAttribute("data-rating")); });
  });
  document.addEventListener("keydown", function (event) {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    // A focused button handles its own space and enter.
    if (event.key === " " && !(event.target && event.target.tagName === "BUTTON")) { event.preventDefault(); flip(); return; }
    if (KEYS[event.key]) rate(KEYS[event.key]);
  });

  function onResult(result) {
    var meta = result && result._meta && result._meta[REVIEW_KEY];
    if (!meta || !Array.isArray(meta.cards)) return;
    cards = meta.cards.filter(function (c) {
      return c && typeof c.id === "string" && typeof c.stamp === "string" && typeof c.prompt === "string" && typeof c.answer === "string";
    });
    appOnly = Number(meta.appOnly) > 0 ? Number(meta.appOnly) : 0;
    index = 0;
    el("card").hidden = false;
    if (!cards.length) {
      el("study").hidden = true;
      el("progress").textContent = "Nothing to review here right now";
      setNote(waitingLine());
      return;
    }
    show();
    setNote(waitingLine());
  }

  function applyContext(ctx) {
    if (!ctx || typeof ctx !== "object") return;
    if (ctx.theme === "dark" || ctx.theme === "light") document.documentElement.style.colorScheme = ctx.theme;
    var vars = ctx.styles && ctx.styles.variables;
    if (!vars || typeof vars !== "object") return;
    Object.keys(vars).forEach(function (name) {
      var value = vars[name];
      if (!/^--[a-z0-9-]+$/.test(name) || typeof value !== "string" || value.length > 200 || value.indexOf("url(") !== -1) return;
      document.documentElement.style.setProperty(name, value);
    });
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var msg = event.data;
    if (!msg || msg.jsonrpc !== "2.0") return;
    if (msg.method === undefined && msg.id !== undefined) {
      var waiting = pending[msg.id];
      if (!waiting) return;
      delete pending[msg.id];
      if (msg.error) waiting.reject(msg.error); else waiting.resolve(msg.result);
      return;
    }
    if (msg.method === "ui/notifications/tool-result") onResult(msg.params);
    else if (msg.method === "ui/notifications/host-context-changed") applyContext(msg.params);
    else if (msg.method === "ui/notifications/tool-cancelled") setNote("This request was cancelled.");
    else if (msg.method === "ui/resource-teardown") {
      if (watcher) watcher.disconnect();
      if (msg.id !== undefined) post({ jsonrpc: "2.0", id: msg.id, result: {} });
    }
  });

  var watcher = null;
  if (typeof ResizeObserver === "function") {
    watcher = new ResizeObserver(function () {
      var box = document.body.getBoundingClientRect();
      notify("ui/notifications/size-changed", { width: Math.ceil(box.width), height: Math.ceil(box.height) });
    });
    watcher.observe(document.body);
  }

  // Exactly the typed contract's three fields (see cards/note-card.ts: sending
  // clientInfo instead of appInfo left every host waiting until it timed out).
  var handshakeWatch = setTimeout(function () {
    console.warn("garden-review-card: no reply to ui/initialize yet");
  }, 3000);
  request("ui/initialize", {
    protocolVersion: PROTOCOL,
    appCapabilities: {},
    appInfo: { name: "garden-review-card", version: "1" }
  }).then(function (res) {
    clearTimeout(handshakeWatch);
    hostCaps = (res && res.hostCapabilities) || {};
    applyContext(res && res.hostContext);
    notify("ui/notifications/initialized");
  }, function (err) {
    clearTimeout(handshakeWatch);
    console.error("garden-review-card: the host refused ui/initialize" + (err && err.message ? ": " + err.message : ""));
  });
})();
</script>
</body>
</html>
`;
