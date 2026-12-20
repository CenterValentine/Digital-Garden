/**
 * The demo SDK, served at `/_dg/sdk.js` on every demo host (LIVE-DEMOS-PLAN
 * §6). Same origin as the page, so there is no CORS and no key: the demo is
 * named by the host it runs on, and the gateway decides what an action may do.
 *
 *   <script src="/_dg/sdk.js"></script>
 *   const { rows } = await dg.call("testimonials");
 *   await dg.call("lead-form", { Name: "Ada", Email: "ada@example.com" });
 *   dg.track("clicked-pricing", { plan: "pro" });
 *   await dg.chat("assistant", "What does the Pro plan include?", { into: bubble });  // formatted, streaming
 *   const { reply } = await dg.chat("assistant", "And Team?", {
 *     onText: (soFar) => { bubble.textContent = soFar; },   // or handle the raw text yourself
 *   });
 *   bubble.innerHTML = await dg.format(reply);              // safe HTML from markdown, any time
 *
 * `dg.call` resolves with the gateway's JSON and rejects with an Error whose
 * message is the gateway's reason (`error.status` carries the HTTP status —
 * 429 means "slow down"). Tiny and dependency-free on purpose: AI-written
 * pages include it with one tag.
 *
 * `dg.chat` (L5) talks to the demo's `ai` action. It remembers the visitor's
 * conversation for the tab (sessionStorage), streams the reply into `onText`,
 * and resolves with `{ reply, conversation, resting }` — a resting assistant
 * (budget, switch) still resolves, with a polite reply to show.
 * `dg.chat.reset("assistant")` starts a fresh conversation.
 *
 * There is no built-in chat window: the page owns its chat UI. Formatting is
 * optional — `{ into: element }` renders the reply as safe HTML while it
 * streams, and `dg.format(text)` does the same for any text. Both load
 * `/_dg/format.js` (marked + DOMPurify, ./chat-format-entry.ts) on first use;
 * pages that never format never load it, and if it can't load the text is
 * shown as plain text.
 */

export const DEMO_SDK_JS = `(function () {
  if (window.dg && window.dg.__garden) return;
  var dg = { __garden: true };
  dg.call = function (action, payload) {
    return fetch("/_dg/api/" + encodeURIComponent(action), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload === undefined ? {} : payload),
      credentials: "same-origin"
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (body) {
        if (response.ok) return body;
        var error = new Error((body && body.error) || "Request failed (" + response.status + ")");
        error.status = response.status;
        error.body = body;
        throw error;
      });
    });
  };
  dg.track = function (name, props) {
    var body = JSON.stringify({ name: String(name || "").slice(0, 64), props: props || {} });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon("/_dg/track", new Blob([body], { type: "application/json" }))) return;
    } catch (e) {}
    fetch("/_dg/track", { method: "POST", headers: { "content-type": "application/json" }, body: body, credentials: "same-origin", keepalive: true }).catch(function () {});
  };
  var formatLoading = null;
  function loadFormat() {
    if (window.dgFormat) return Promise.resolve(window.dgFormat);
    if (!formatLoading) {
      formatLoading = new Promise(function (resolve, reject) {
        var script = document.createElement("script");
        script.src = "/_dg/format.js";
        script.async = true;
        script.onload = function () { window.dgFormat ? resolve(window.dgFormat) : reject(new Error("Formatting unavailable")); };
        script.onerror = function () { formatLoading = null; reject(new Error("Formatting unavailable")); };
        (document.head || document.documentElement).appendChild(script);
      });
    }
    return formatLoading;
  }
  dg.format = function (text) {
    return loadFormat().then(function (format) { return format(String(text == null ? "" : text)); });
  };
  function chatKey(action) { return "dg_chat:" + action; }
  dg.chat = function (action, message, options) {
    options = options || {};
    var into = options.into || null;
    var formatter = null;
    var shown = "";
    function paint(text) {
      shown = text;
      if (!into) return;
      if (formatter) into.innerHTML = formatter(text);
      else into.textContent = text;
    }
    if (into) loadFormat().then(function (format) { formatter = format; paint(shown); }, function () {});
    var conversation = null;
    try { conversation = sessionStorage.getItem(chatKey(action)); } catch (e) {}
    return fetch("/_dg/api/" + encodeURIComponent(action), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(conversation ? { message: String(message), conversation: conversation } : { message: String(message) }),
      credentials: "same-origin"
    }).then(function (response) {
      var type = response.headers.get("content-type") || "";
      if (type.indexOf("application/json") !== -1) {
        return response.json().catch(function () { return {}; }).then(function (body) {
          if (!response.ok) {
            var error = new Error((body && body.error) || "Request failed (" + response.status + ")");
            error.status = response.status;
            error.body = body;
            throw error;
          }
          if (body.ended) { try { sessionStorage.removeItem(chatKey(action)); } catch (e) {} }
          if (body.reply) paint(body.reply);
          if (options.onText && body.reply) options.onText(body.reply, body.reply);
          return { reply: body.reply || "", conversation: body.conversation || null, resting: !!body.resting };
        });
      }
      var id = response.headers.get("x-dg-conversation");
      if (id) { try { sessionStorage.setItem(chatKey(action), id); } catch (e) {} }
      var reader = response.body.getReader();
      var decoder = new TextDecoder();
      var text = "";
      function pump() {
        return reader.read().then(function (part) {
          if (part.done) return { reply: text, conversation: id, resting: false };
          var chunk = decoder.decode(part.value, { stream: true });
          text += chunk;
          paint(text);
          if (options.onText) options.onText(text, chunk);
          return pump();
        });
      }
      return pump();
    });
  };
  dg.chat.reset = function (action) { try { sessionStorage.removeItem(chatKey(action)); } catch (e) {} };
  window.dg = dg;
})();
`;
