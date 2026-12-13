/**
 * The demo SDK, served at `/_dg/sdk.js` on every demo host (LIVE-DEMOS-PLAN
 * §6). Same origin as the page, so there is no CORS and no key: the demo is
 * named by the host it runs on, and the gateway decides what an action may do.
 *
 *   <script src="/_dg/sdk.js"></script>
 *   const { rows } = await dg.call("testimonials");
 *   await dg.call("lead-form", { Name: "Ada", Email: "ada@example.com" });
 *   dg.track("clicked-pricing", { plan: "pro" });
 *
 * `dg.call` resolves with the gateway's JSON and rejects with an Error whose
 * message is the gateway's reason (`error.status` carries the HTTP status —
 * 429 means "slow down"). Tiny and dependency-free on purpose: AI-written
 * pages include it with one tag.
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
  window.dg = dg;
})();
`;
